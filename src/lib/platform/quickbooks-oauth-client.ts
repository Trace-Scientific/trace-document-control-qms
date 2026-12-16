import { z } from "zod";

type OAuthConfig={clientId:string;clientSecret:string;redirectUri:string};
const tokenSchema=z.object({
 access_token:z.string().min(1).max(16000),
 refresh_token:z.string().min(1).max(16000),
 token_type:z.string().refine(value=>value.toLowerCase()==="bearer"),
 expires_in:z.number().int().positive().max(86400),
 x_refresh_token_expires_in:z.number().int().positive().max(31536000)
}).refine(value=>value.x_refresh_token_expires_in>=value.expires_in);

function config():OAuthConfig {
 const clientId=process.env.QBO_SANDBOX_CLIENT_ID;
 const clientSecret=process.env.QBO_SANDBOX_CLIENT_SECRET;
 const redirectUri=process.env.QBO_SANDBOX_REDIRECT_URI;
 if(!clientId||!clientSecret||!redirectUri)throw new Error("QuickBooks sandbox is not configured");
 const url=new URL(redirectUri);
 if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)throw new Error("Invalid QuickBooks redirect configuration");
 return {clientId,clientSecret,redirectUri};
}

export function quickBooksAuthorizationUrl(state:string):string {
 const {clientId,redirectUri}=config();
 if(!/^[A-Za-z0-9_-]{43}$/.test(state))throw new Error("Invalid authorization state");
 const url=new URL("https://appcenter.intuit.com/connect/oauth2");
 url.search=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,response_type:"code",scope:"com.intuit.quickbooks.accounting",state}).toString();
 return url.toString();
}

export async function exchangeQuickBooksAuthorizationCode(code:string){
 if(!code||code.length>4096)throw new Error("Invalid QuickBooks authorization code");
 const {clientId,clientSecret,redirectUri}=config();
 const startedAt=Date.now();
 const response=await fetch("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",{
 method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000),
 headers:{Authorization:"Basic "+Buffer.from(clientId+":"+clientSecret).toString("base64"),Accept:"application/json","Content-Type":"application/x-www-form-urlencoded"},
 body:new URLSearchParams({grant_type:"authorization_code",code,redirect_uri:redirectUri})
 });
 if(!response.ok)throw new Error("QuickBooks authorization exchange failed");
 const parsed=tokenSchema.safeParse(await response.json());
 if(!parsed.success)throw new Error("Invalid QuickBooks token response");
 return {accessToken:parsed.data.access_token,refreshToken:parsed.data.refresh_token,accessExpiresAt:new Date(startedAt+parsed.data.expires_in*1000),refreshExpiresAt:new Date(startedAt+parsed.data.x_refresh_token_expires_in*1000)};
}

export async function refreshQuickBooksTokens(refreshToken:string){
 if(!refreshToken||refreshToken.length>16000)throw new Error("Invalid QuickBooks refresh token");
 const {clientId,clientSecret}=config();
 const startedAt=Date.now();
 const response=await fetch("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",{
 method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000),
 headers:{Authorization:"Basic "+Buffer.from(clientId+":"+clientSecret).toString("base64"),Accept:"application/json","Content-Type":"application/x-www-form-urlencoded"},
 body:new URLSearchParams({grant_type:"refresh_token",refresh_token:refreshToken})
 });
 if(!response.ok)throw new Error("QuickBooks token refresh failed");
 const parsed=tokenSchema.safeParse(await response.json());
 if(!parsed.success)throw new Error("Invalid QuickBooks token response");
 return {accessToken:parsed.data.access_token,refreshToken:parsed.data.refresh_token,accessExpiresAt:new Date(startedAt+parsed.data.expires_in*1000),refreshExpiresAt:new Date(startedAt+parsed.data.x_refresh_token_expires_in*1000)};
}

export async function revokeQuickBooksToken(token:string){
 if(!token||token.length>16000)throw new Error("Invalid QuickBooks token");
 const {clientId,clientSecret}=config();
 const response=await fetch("https://developer.api.intuit.com/v2/oauth2/tokens/revoke",{
 method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000),
 headers:{Authorization:"Basic "+Buffer.from(clientId+":"+clientSecret).toString("base64"),Accept:"application/json","Content-Type":"application/json"},
 body:JSON.stringify({token})
 });
 if(!response.ok)throw new Error("QuickBooks revocation not confirmed");
}
