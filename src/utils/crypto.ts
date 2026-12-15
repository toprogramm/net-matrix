import { NetEnvironment } from '../types';
import { normalizeEnvironmentForSave } from './envSchema';

export const ENC_VERSION = 1 as const;
export const ENC_KDF = 'PBKDF2-SHA256' as const;
export const DEFAULT_ITERATIONS = 600_000;
const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;

export interface EncryptedEnvelope {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  payload: string;
}

export interface SessionCryptoKey {
  key: CryptoKey;
  salt: string;
  iterations: number;
}

function getSubtle(): SubtleCrypto {
  if (typeof window === 'undefined' || !window.crypto || !window.crypto.subtle) {
    throw new Error(
      'Web Crypto API (crypto.subtle) недоступен в текущем окружении. Откройте файл локально (file://) или по HTTPS/localhost.'
    );
  }
  return window.crypto.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function generateRandomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const bytes = new Uint8Array(buffer);
  window.crypto.getRandomValues(bytes);
  return bytes;
}

export function isEncryptedEnvelope(data: unknown): data is EncryptedEnvelope {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  return (
    obj.v === ENC_VERSION &&
    obj.kdf === ENC_KDF &&
    typeof obj.iterations === 'number' &&
    Number.isInteger(obj.iterations) &&
    obj.iterations > 0 &&
    typeof obj.salt === 'string' &&
    obj.salt.length > 0 &&
    typeof obj.iv === 'string' &&
    obj.iv.length > 0 &&
    typeof obj.payload === 'string' &&
    obj.payload.length > 0
  );
}

export async function deriveKey(
  password: string,
  saltBytes: Uint8Array<ArrayBuffer>,
  iterations: number = DEFAULT_ITERATIONS
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const passwordKey = await subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    passwordKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false, // extractable: false — ключ нельзя извлечь из памяти
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts the environment with an active session CryptoKey using a fresh 12-byte IV
 * while preserving the session's salt and iterations.
 */
export async function encryptEnvironment(
  env: NetEnvironment,
  sessionKey: SessionCryptoKey
): Promise<EncryptedEnvelope> {
  const subtle = getSubtle();
  const normalized = normalizeEnvironmentForSave(env);
  const plaintext = new TextEncoder().encode(JSON.stringify(normalized));
  const ivBytes = generateRandomBytes(IV_BYTE_LENGTH);

  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv: ivBytes },
    sessionKey.key,
    plaintext
  );

  return {
    v: ENC_VERSION,
    kdf: ENC_KDF,
    iterations: sessionKey.iterations,
    salt: sessionKey.salt,
    iv: bytesToBase64(ivBytes),
    payload: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

/**
 * Generates new random salt (16 bytes) and IV (12 bytes), derives a fresh CryptoKey,
 * and encrypts the environment. Used on initial password setup and password change.
 */
export async function encryptWithNewPassword(
  env: NetEnvironment,
  password: string,
  iterations: number = DEFAULT_ITERATIONS
): Promise<{ envelope: EncryptedEnvelope; sessionKey: SessionCryptoKey }> {
  const saltBytes = generateRandomBytes(SALT_BYTE_LENGTH);
  const salt = bytesToBase64(saltBytes);
  const key = await deriveKey(password, saltBytes, iterations);
  const sessionKey: SessionCryptoKey = { key, salt, iterations };
  const envelope = await encryptEnvironment(env, sessionKey);
  return { envelope, sessionKey };
}

/**
 * Decrypts an EncryptedEnvelope with the provided password and returns the raw JSON string
 * together with the derived non-extractable SessionCryptoKey for subsequent saves.
 */
export async function decryptEnvelope(
  envelope: EncryptedEnvelope,
  password: string
): Promise<{ rawJson: string; sessionKey: SessionCryptoKey }> {
  const subtle = getSubtle();

  let saltBytes: Uint8Array<ArrayBuffer>;
  let ivBytes: Uint8Array<ArrayBuffer>;
  let ciphertextBytes: Uint8Array<ArrayBuffer>;

  try {
    saltBytes = base64ToBytes(envelope.salt);
    ivBytes = base64ToBytes(envelope.iv);
    ciphertextBytes = base64ToBytes(envelope.payload);
  } catch {
    throw new Error('Повреждённый формат Base64 в файле .enc.');
  }

  const key = await deriveKey(password, saltBytes, envelope.iterations);

  try {
    const decryptedBuffer = await subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes },
      key,
      ciphertextBytes
    );
    const rawJson = new TextDecoder().decode(decryptedBuffer);
    return {
      rawJson,
      sessionKey: {
        key,
        salt: envelope.salt,
        iterations: envelope.iterations,
      },
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'OperationError') {
      throw new Error('Неверный пароль или повреждённый файл .enc.');
    }
    throw new Error('Не удалось расшифровать файл .enc. Проверьте пароль и целостность файла.');
  }
}

export function serializeEnvelope(envelope: EncryptedEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}
