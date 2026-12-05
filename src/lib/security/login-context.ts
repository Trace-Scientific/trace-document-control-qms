export const PLATFORM_LOGIN_CODE = "trace-qms";

export type LoginContext =
  | { scope: "PLATFORM"; loginCode: typeof PLATFORM_LOGIN_CODE }
  | { scope: "LABORATORY"; loginCode: string };

/** Classifies requested context only; never establishes authorization. */
export function classifyLoginContext(code: string): LoginContext {
  const loginCode = code.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{2,49}$/.test(loginCode)) {
    throw new Error("Invalid login context");
  }
  return loginCode === PLATFORM_LOGIN_CODE
    ? { scope: "PLATFORM", loginCode: PLATFORM_LOGIN_CODE }
    : { scope: "LABORATORY", loginCode };
}
