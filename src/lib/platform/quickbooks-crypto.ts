import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export type AccountingEnvironment = "SANDBOX" | "PRODUCTION";
export type TokenKind = "access" | "refresh";
export type TokenBinding = { environment: AccountingEnvironment; connectionId: string; keyVersion: string; kind: TokenKind };

function aad(binding: TokenBinding): Buffer {
  return Buffer.from(JSON.stringify(["trace-qms-qbo-v1",binding.environment,binding.connectionId,binding.keyVersion,binding.kind]),"utf8");
}

function checkKey(key: Buffer) {
  if(key.length!==32) throw new Error("Invalid accounting encryption key");
}

export function encryptAccountingToken(token:string,key:Buffer,binding:TokenBinding):string {
  checkKey(key);
  if(!token || Buffer.byteLength(token,"utf8")>16000) throw new Error("Invalid accounting token");
  const iv=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(aad(binding));
  const encrypted=Buffer.concat([cipher.update(token,"utf8"),cipher.final()]);
  return ["v1",iv.toString("base64url"),cipher.getAuthTag().toString("base64url"),encrypted.toString("base64url")].join(".");
}

export function decryptAccountingToken(value:string,key:Buffer,binding:TokenBinding):string {
  checkKey(key);
  try {
    const parts=value.split(".");
    if(parts.length!==4||parts[0]!=="v1"||parts.slice(1).some(part=>!/^[A-Za-z0-9_-]+$/.test(part))) throw new Error();
    const iv=Buffer.from(parts[1],"base64url");
    const tag=Buffer.from(parts[2],"base64url");
    const encrypted=Buffer.from(parts[3],"base64url");
    if(iv.length!==12||tag.length!==16||encrypted.length===0||encrypted.length>16000) throw new Error();
    const decipher=createDecipheriv("aes-256-gcm",key,iv,{authTagLength:16});
    decipher.setAAD(aad(binding));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted),decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Accounting token authentication failed");
  }
}

export function createAccountingOAuthState():string {
  return randomBytes(32).toString("base64url");
}

export function hashAccountingOAuthState(state:string):string {
  if(!/^[A-Za-z0-9_-]{43}$/.test(state)) throw new Error("Invalid accounting authorization state");
  return createHash("sha256").update(state,"utf8").digest("hex");
}
