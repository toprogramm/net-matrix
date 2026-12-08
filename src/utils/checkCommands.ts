import { ConnectivityRule, DevicePool, Protocol } from '../types';
import { resolveEndpoint } from './export';

export type CheckTool = 'tnc' | 'nc' | 'curl' | 'telnet' | 'ps-udp';
export type CheckOS = 'linux' | 'windows';

export interface ParsedPorts {
  ports: string[];
  hasRanges: boolean;
}

export interface GeneratedCheck {
  /** Пакетная команда (если целей/портов > 1 и инструмент поддерживает пакетный запуск) */
  batchCommand?: string;
  /** Список отдельных простых команд (по одной на каждый host:port) */
  individualCommands: string[];
  note?: string;
}

export function extractTargets(rule: ConnectivityRule, pools: DevicePool[]): string[] {
  const dst = resolveEndpoint(rule.destination, pools);

  if (dst.scope === 'custom' && rule.destination.customAddress?.trim()) {
    return rule.destination.customAddress
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  if (dst.pool && dst.pool.hosts.length > 0) {
    return dst.pool.hosts.map((h) => h.ip);
  }

  if (dst.address && dst.address !== '—') {
    return [dst.address];
  }

  return ['<TARGET_IP>'];
}

export function extractPorts(portsStr: string): ParsedPorts {
  const tokens = portsStr
    .split(/[,;/\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d+(?:[-–]\d+)?$/.test(s))
    .map((s) => s.replace('–', '-'));

  const hasRanges = tokens.some((t) => t.includes('-'));
  return {
    ports: tokens.length > 0 ? tokens : ['443'],
    hasRanges,
  };
}

function firstPortOf(token: string): string {
  return token.includes('-') ? token.split('-')[0] : token;
}

function shellQuote(val: string): string {
  return `'${val.replace(/'/g, "'\\''")}'`;
}

function psQuote(val: string): string {
  return `'${val.replace(/'/g, "''")}'`;
}

function buildIndividualCommands(
  os: CheckOS,
  tool: CheckTool,
  targets: string[],
  ports: string[],
  protocol: Protocol
): string[] {
  const isUdp = protocol === 'UDP';
  const isMixed = protocol === 'TCP+UDP';

  if (protocol === 'ICMP') {
    return targets.map((h) => (os === 'windows' ? `tnc ${h}` : `ping -c 3 ${h}`));
  }

  const list: string[] = [];
  for (const h of targets) {
    for (const p of ports) {
      switch (tool) {
        case 'tnc':
          list.push(`tnc ${h} -Port ${p}`);
          break;
        case 'nc':
          if (isMixed) {
            list.push(`nc -zv -w 3 ${h} ${p}`);
            list.push(`nc -zvu -w 3 ${h} ${p}`);
          } else if (isUdp) {
            list.push(`nc -zvu -w 3 ${h} ${p}`);
          } else {
            list.push(`nc -zv -w 3 ${h} ${p}`);
          }
          break;
        case 'curl':
          list.push(
            os === 'windows'
              ? `curl.exe -v --connect-timeout 2 --max-time 2 telnet://${h}:${p}`
              : `curl -v --connect-timeout 2 --max-time 2 telnet://${h}:${p}`
          );
          break;
        case 'telnet':
          list.push(`telnet ${h} ${p}`);
          break;
        case 'ps-udp':
          list.push(
            `$u=New-Object Net.Sockets.UdpClient; $u.Client.ReceiveTimeout=2000; $u.Connect(${psQuote(h)},${p}); [void]$u.Send([byte[]]@(0),1); try{[void]$u.Receive([ref]$null);"OPEN UDP ${h}:${p}"}catch{if($_.Exception.InnerException.SocketErrorCode -eq 'TimedOut'){"OPEN|FILTERED UDP ${h}:${p}"}else{"CLOSED UDP ${h}:${p}"}}finally{$u.Close()}`
          );
          break;
      }
    }
  }
  return list;
}

export function buildCheckCommand(
  os: CheckOS,
  tool: CheckTool,
  targets: string[],
  portsStr: string,
  protocol: Protocol
): GeneratedCheck {
  const cleanTargets = targets.length > 0 ? targets : ['<TARGET_IP>'];
  const { ports, hasRanges } = extractPorts(portsStr);
  const singlePorts = ports.map(firstPortOf);
  const isUdp = protocol === 'UDP';
  const isMixed = protocol === 'TCP+UDP';

  const individualCommands = buildIndividualCommands(os, tool, cleanTargets, singlePorts, protocol);
  const isMulti = individualCommands.length > 1;

  const warnings: string[] = [];
  if (cleanTargets.some((t) => t.includes('/') || t.includes('*'))) {
    warnings.push('В целях есть подсеть (/CIDR) или wildcard (*) — замените их на конкретный IP или FQDN.');
  }
  if (hasRanges) {
    warnings.push('Для диапазонов портов подставлен первый порт диапазона.');
  }

  if (protocol === 'ICMP') {
    const batchCommand = isMulti
      ? os === 'windows'
        ? `@(${cleanTargets.map(psQuote).join(',')}) | ForEach-Object { tnc $_ | Select-Object ComputerName,PingSucceeded } | Format-Table -AutoSize`
        : `for h in ${cleanTargets.map(shellQuote).join(' ')}; do ping -c 2 -W 2 "$h" >/dev/null 2>&1 && echo "OK   ICMP $h" || echo "FAIL ICMP $h"; done`
      : undefined;
    return { batchCommand, individualCommands, note: warnings.join(' ') || undefined };
  }

  // ===== WINDOWS (PowerShell) =====
  if (os === 'windows') {
    switch (tool) {
      case 'tnc': {
        if (isUdp || isMixed) {
          warnings.push('Test-NetConnection (tnc) проверяет только TCP. Для UDP используйте nc на Linux/WSL.');
        }
        const batchCommand = isMulti
          ? `@(${cleanTargets.map(psQuote).join(',')}) | ForEach-Object { $h=$_; @(${singlePorts.join(',')}) | ForEach-Object { tnc $h -Port $_ } } | Select-Object ComputerName,RemotePort,TcpTestSucceeded | Format-Table -AutoSize`
          : undefined;
        return { batchCommand, individualCommands, note: warnings.join(' ') || undefined };
      }

      case 'curl': {
        if (isUdp || isMixed) {
          warnings.push('curl.exe telnet:// проверяет только TCP.');
        }
        const batchCommand = isMulti
          ? `@(${cleanTargets.map(psQuote).join(',')}) | ForEach-Object { $h=$_; @(${singlePorts.join(',')}) | ForEach-Object { $out = ("" | curl.exe -sv --connect-timeout 2 --max-time 2 "telnet://\${h}:$_" 2>&1 | Out-String); if ($out -match 'Connected to|Established connection to') { "OK   TCP \${h}:$_" } else { "FAIL TCP \${h}:$_" } } }`
          : undefined;
        return { batchCommand, individualCommands, note: warnings.join(' ') || undefined };
      }

      case 'telnet': {
        if (isUdp || isMixed) {
          warnings.push('telnet проверяет только TCP.');
        }
        if (isMulti) {
          warnings.push('В Windows telnet.exe интерактивный — запускайте команды по одной (для пакетной проверки используйте tnc или curl).');
        }
        return { individualCommands, note: warnings.join(' ') || undefined };
      }

      case 'nc': {
        warnings.push('На Windows утилита nc не встроена — запускайте в WSL / Git Bash или используйте ncat (Nmap).');
        const hostsList = cleanTargets.map(shellQuote).join(' ');
        const portsList = singlePorts.join(' ');
        const body = isMixed
          ? `nc -zv -w 3 "$h" "$p" >/dev/null 2>&1 && echo "OK   TCP $h:$p" || echo "FAIL TCP $h:$p"; nc -zvu -w 3 "$h" "$p" >/dev/null 2>&1 && echo "OK   UDP $h:$p" || echo "FAIL UDP $h:$p"`
          : isUdp
          ? `nc -zvu -w 3 "$h" "$p" >/dev/null 2>&1 && echo "OK   UDP $h:$p" || echo "FAIL UDP $h:$p"`
          : `nc -zv -w 3 "$h" "$p" >/dev/null 2>&1 && echo "OK   TCP $h:$p" || echo "FAIL TCP $h:$p"`;
        const batchCommand = isMulti
          ? `for h in ${hostsList}; do for p in ${portsList}; do ${body}; done; done`
          : undefined;
        return { batchCommand, individualCommands, note: warnings.join(' ') };
      }

      case 'ps-udp': {
        warnings.push('OPEN = сервис ответил; CLOSED = порт закрыт (ICMP Unreachable); OPEN|FILTERED = таймаут (открыт без ответа на пустой пакет или дропается фаерволом).');
        const batchCommand = isMulti
          ? `@(${cleanTargets.map(psQuote).join(',')}) | ForEach-Object { $h=$_; @(${singlePorts.join(',')}) | ForEach-Object { $p=$_; $u=New-Object Net.Sockets.UdpClient; $u.Client.ReceiveTimeout=2000; $u.Connect($h,$p); [void]$u.Send([byte[]]@(0),1); try{[void]$u.Receive([ref]$null);"OPEN          UDP \${h}:$p"}catch{if($_.Exception.InnerException.SocketErrorCode -eq 'TimedOut'){"OPEN|FILTERED UDP \${h}:$p"}else{"CLOSED        UDP \${h}:$p"}}finally{$u.Close()} } }`
          : undefined;
        return { batchCommand, individualCommands, note: warnings.join(' ') };
      }
    }
  }

  // ===== LINUX / macOS (sh / bash) =====
  switch (tool) {
    case 'nc': {
      const hostsList = cleanTargets.map(shellQuote).join(' ');
      const portsList = singlePorts.join(' ');
      const body = isMixed
        ? `nc -zv -w 3 "$h" "$p" >/dev/null 2>&1 && echo "OK   TCP $h:$p" || echo "FAIL TCP $h:$p"; nc -zvu -w 3 "$h" "$p" >/dev/null 2>&1 && echo "OK   UDP $h:$p" || echo "FAIL UDP $h:$p"`
        : isUdp
        ? `nc -zvu -w 3 "$h" "$p" >/dev/null 2>&1 && echo "OK   UDP $h:$p" || echo "FAIL UDP $h:$p"`
        : `nc -zv -w 3 "$h" "$p" >/dev/null 2>&1 && echo "OK   TCP $h:$p" || echo "FAIL TCP $h:$p"`;
      const batchCommand = isMulti
        ? `for h in ${hostsList}; do for p in ${portsList}; do ${body}; done; done`
        : undefined;
      return { batchCommand, individualCommands, note: warnings.join(' ') || undefined };
    }

    case 'curl': {
      if (isUdp || isMixed) {
        warnings.push('curl telnet:// проверяет только TCP. Для UDP используйте nc.');
      }
      const hostsList = cleanTargets.map(shellQuote).join(' ');
      const portsList = singlePorts.join(' ');
      const batchCommand = isMulti
        ? `for h in ${hostsList}; do for p in ${portsList}; do (curl -sv --connect-timeout 2 --max-time 2 "telnet://$h:$p" </dev/null 2>&1 | grep -Eq "Connected to|Established connection to" && echo "OK   TCP $h:$p" || echo "FAIL TCP $h:$p"); done; done`
        : undefined;
      return { batchCommand, individualCommands, note: warnings.join(' ') || undefined };
    }

    case 'telnet': {
      if (isUdp || isMixed) {
        warnings.push('telnet проверяет только TCP. Для UDP используйте nc.');
      }
      const hostsList = cleanTargets.map(shellQuote).join(' ');
      const portsList = singlePorts.join(' ');
      const batchCommand = isMulti
        ? `for h in ${hostsList}; do for p in ${portsList}; do (echo quit | timeout 3 telnet "$h" "$p" 2>&1 | grep -qi "Connected" && echo "OK   TCP $h:$p" || echo "FAIL TCP $h:$p"); done; done`
        : undefined;
      return { batchCommand, individualCommands, note: warnings.join(' ') || undefined };
    }

    case 'tnc': {
      warnings.push('tnc (Test-NetConnection) — команда Windows PowerShell. Для Linux выберите nc, curl или telnet.');
      const batchCommand = isMulti
        ? `@(${cleanTargets.map(psQuote).join(',')}) | ForEach-Object { $h=$_; @(${singlePorts.join(',')}) | ForEach-Object { tnc $h -Port $_ } } | Select-Object ComputerName,RemotePort,TcpTestSucceeded | Format-Table -AutoSize`
        : undefined;
      return { batchCommand, individualCommands, note: warnings.join(' ') };
    }

    case 'ps-udp': {
      warnings.push('PS UDP (UdpClient) — команда Windows PowerShell. Для UDP на Linux выберите nc.');
      const batchCommand = isMulti
        ? `@(${cleanTargets.map(psQuote).join(',')}) | ForEach-Object { $h=$_; @(${singlePorts.join(',')}) | ForEach-Object { $p=$_; $u=New-Object Net.Sockets.UdpClient; $u.Client.ReceiveTimeout=2000; $u.Connect($h,$p); [void]$u.Send([byte[]]@(0),1); try{[void]$u.Receive([ref]$null);"OPEN          UDP \${h}:$p"}catch{if($_.Exception.InnerException.SocketErrorCode -eq 'TimedOut'){"OPEN|FILTERED UDP \${h}:$p"}else{"CLOSED        UDP \${h}:$p"}}finally{$u.Close()} } }`
        : undefined;
      return { batchCommand, individualCommands, note: warnings.join(' ') };
    }
  }
}
