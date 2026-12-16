import { LoginForm } from "../../login/login-form";
import styles from "../../login/page.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trace QMS | Platform sign-in", robots: { index: false, follow: false } };

export default function PlatformLoginPage() {
  const tier = process.env.DEPLOYMENT_TIER;
  const environmentLabel = tier === "demo" ? "Demo environment" : tier === "development-preview" ? "Development preview" : undefined;
  return <main className={styles.page}>
    <section className={styles.hero}>
      <div>
        <p className={styles.eyebrow}>Trace Scientific</p>
        <h1>Platform Administration</h1>
        <p className={styles.lede}>Authorized platform administrators only.</p>
      </div>
      <LoginForm platformLogin environmentLabel={environmentLabel} />
    </section>
  </main>;
}
