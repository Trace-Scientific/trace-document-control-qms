"use client";

import { useEffect,useRef,useState,type FormEvent } from "react";
import Link from "next/link";
import styles from "../page.module.css";

export default function AdministratorEnrollmentPage(){
  const token=useRef("");
  const initialized=useRef(false);
  const submitting=useRef(false);
  const [ready,setReady]=useState(false);
  const [valid,setValid]=useState(false);
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [show,setShow]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    if(initialized.current)return;
    initialized.current=true;
    const value=new URLSearchParams(window.location.hash.slice(1)).get("token");
    if(value&&/^[A-Za-z0-9_-]{43}$/.test(value))token.current=value;
    window.history.replaceState(null,"",window.location.pathname);
    setValid(Boolean(token.current));setReady(true);
  },[]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(submitting.current||!token.current||done)return;
    const element=event.currentTarget;
    const form=new FormData(element);
    const password=String(form.get("password")??"");
    if(password!==form.get("confirmation")){setError("Passwords do not match.");return;}
    submitting.current=true;setBusy(true);setError("");
    try{
      const response=await fetch("/api/auth/administrator-enrollment/complete",{method:"POST",cache:"no-store",headers:{"content-type":"application/json"},body:JSON.stringify({token:token.current,password})});
      if(response.ok){element.reset();token.current="";setShow(false);setDone(true);}
      else if(response.status===503)setError("Enrollment is currently unavailable. Contact your Trace QMS administrator.");
      else if(response.status===429)setError("Too many attempts. Please try again later.");
      else setError("Enrollment could not be completed. Check your password or request a new invitation.");
    }catch{setError("Unable to connect. Please try again.");}
    finally{submitting.current=false;setBusy(false);}
  }
  return <main style={{maxWidth:"32rem",margin:"3rem auto",padding:"1rem"}}>
    <form method="post" className={styles.loginCard} onSubmit={submit}>
      <div className={styles.loginHeading}>
        <h2>{done?"Administrator enrollment completed":"Set up your laboratory administrator account"}</h2>
        <p>{done?"Your password has been established. Your laboratory must be activated before you can sign in.":"Create a password of at least 12 characters for your Trace QMS account."}</p>
      </div>
      {!ready?<p role="status">Checking invitation link…</p>:!valid?<p role="alert">Invalid invitation link. Contact your Trace QMS administrator for a new invitation.</p>:done?<p role="status">Enrollment successful. No further action is required until activation.</p>:<>
        <div className={styles.loginFields}>
          <label><span>New password</span><input name="password" type={show?"text":"password"} autoComplete="new-password" minLength={12} maxLength={256} required disabled={busy}/></label>
          <label><span>Confirm password</span><input name="confirmation" type={show?"text":"password"} autoComplete="new-password" minLength={12} maxLength={256} required disabled={busy}/></label>
          <label style={{display:"flex",alignItems:"center",gap:"0.5rem"}}><input style={{width:"auto"}} type="checkbox" checked={show} onChange={event=>setShow(event.target.checked)} disabled={busy}/>Show passwords</label>
        </div>
        {error&&<p className={styles.error} role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy?"Creating account…":"Complete enrollment"}</button>
      </>}
      <Link href="/login">Return to login</Link>
    </form>
  </main>;
}
