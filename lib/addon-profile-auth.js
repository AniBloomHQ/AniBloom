import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const SESSION_SECONDS = 30 * 60;
const COOKIE_NAME = "anibloom_profile";
const HOME_COOKIE_NAME = "anibloom_profile_home";

export function validNewPassword(password) {
  return typeof password === "string"
    && [...password].length >= 12 && Buffer.byteLength(password) <= 256;
}

export async function createProfileCredentials(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = await derive(password, salt, 32, SCRYPT_OPTIONS);
  return { salt, passwordHash: hash.toString("hex"), sessionKey: randomBytes(32).toString("hex") };
}

export async function checkProfilePassword(password, record) {
  if (!password || Buffer.byteLength(password) > 256) return false;
  const hash = await derive(password, record.salt, 32, SCRYPT_OPTIONS);
  return timingSafeEqual(hash, Buffer.from(record.passwordHash, "hex"));
}

function sign(value, key) {
  return createHmac("sha256", Buffer.from(key, "hex")).update(value).digest();
}

function makeCookie(name, value, path, maxAge, secure) {
  return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

function cookieValue(header, name) {
  if (typeof header !== "string") return "";
  const cookie = header.split(";").map(value => value.trim()).find(value => value.startsWith(name + "="));
  return cookie?.slice(name.length + 1) ?? "";
}

function sessionTime() {
  return Math.floor(Date.now() / 1000);
}

export function makeHomeProfileCookie(id, key, expires, secure) {
  const hint = `${id}.${expires}`;
  return makeCookie(HOME_COOKIE_NAME, `${hint}.${sign(`home:${hint}`, key).toString("hex")}`,
    "/", Math.max(0, expires - sessionTime()), secure);
}

export function makeProfileCookies(id, key, secure) {
  const expires = sessionTime() + SESSION_SECONDS;
  const signature = sign(`${id}.${expires}`, key).toString("hex");
  return [makeCookie(COOKIE_NAME, `${expires}.${signature}`, `/${id}/configure`, SESSION_SECONDS, secure),
    makeHomeProfileCookie(id, key, expires, secure)];
}

export function clearProfileCookies(id, request, secure) {
  const cookies = [makeCookie(COOKIE_NAME, "", `/${id}/configure`, 0, secure)];
  if (readHomeProfileCookie(request.headers.get("cookie"))?.id === id) {
    cookies.push(makeCookie(HOME_COOKIE_NAME, "", "/", 0, secure));
  }
  return cookies;
}

export function readHomeProfileCookie(header) {
  const match = /^([0-9a-f-]{36})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(cookieValue(header, HOME_COOKIE_NAME));
  if (!match || Number(match[2]) <= sessionTime()) return null;
  return { id: match[1], expires: Number(match[2]), signature: match[3] };
}

export function verifyHomeProfileCookie(cookie, key) {
  return timingSafeEqual(Buffer.from(cookie.signature, "hex"), sign(`home:${cookie.id}.${cookie.expires}`, key));
}

export function readProfileSession(request, id, key) {
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(cookieValue(request.headers.get("cookie"), COOKIE_NAME));
  if (!match || Number(match[1]) <= sessionTime()) return null;
  const [, expires, signature] = match;
  return timingSafeEqual(Buffer.from(signature, "hex"), sign(`${id}.${expires}`, key))
    ? { expires: Number(expires), signature } : null;
}

export function isSignedIn(request, id, key) {
  return readProfileSession(request, id, key) !== null;
}
