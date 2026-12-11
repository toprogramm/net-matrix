import React from 'react';

interface TokenListProps {
  value: string;
  className?: string;
  emptyText?: string;
  /** When true, renders tokens directly as siblings inside a parent flex-wrap container. */
  inline?: boolean;
}

/**
 * Renders comma/semicolon-separated network tokens (IPs, CIDRs, FQDNs, ports, port ranges)
 * so each token stays intact on a single line or wraps completely onto the next line,
 * never splitting mid-IP or mid-port.
 */
export function TokenList({
  value,
  className = '',
  emptyText = '—',
  inline = false,
}: TokenListProps) {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '—') {
    return <span className={`whitespace-nowrap ${className}`}>{emptyText}</span>;
  }

  const rawItems = trimmed
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (rawItems.length === 0) {
    return <span className={`whitespace-nowrap ${className}`}>{emptyText}</span>;
  }

  const tokens: { text: string; key: string }[] = [];
  rawItems.forEach((item, itemIdx) => {
    const hasTrailingComma = itemIdx < rawItems.length - 1;
    const words = item.split(/\s+/).filter(Boolean);
    words.forEach((word, wordIdx) => {
      const isLastWord = wordIdx === words.length - 1;
      tokens.push({
        key: `${itemIdx}-${wordIdx}`,
        text: isLastWord && hasTrailingComma ? `${word},` : word,
      });
    });
  });

  const items = tokens.map((token) => (
    <span
      key={token.key}
      className={`${token.text.length > 48 ? 'break-words' : 'whitespace-nowrap'}${
        inline && className ? ` ${className}` : ''
      }`}
    >
      {token.text}
    </span>
  ));

  if (inline) {
    return <>{items}</>;
  }

  return (
    <span className={`inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 ${className}`}>
      {items}
    </span>
  );
}
