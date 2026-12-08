import { Link } from "react-router-dom";
import LegalDocumentLayout from "@/components/LegalDocumentLayout";

export default function TermsOfService() {
  return (
    <LegalDocumentLayout title="Terms of Service">
      <section>
        <h2>Who the service is for</h2>
        <p>
          The DSP driver app is provided for delivery service partner (DSP) tenants, their staff
          (admin, HR, finance), and driver applicants using onboarding. By creating an account or
          submitting an application you agree to these terms.
        </p>
      </section>

      <section>
        <h2>Acceptable use</h2>
        <ul>
          <li>Use the app only for legitimate onboarding, operations, and pay-related work for your organisation.</li>
          <li>Do not misuse accounts, attempt to access another tenant’s data, or upload unlawful or harmful content.</li>
          <li>Keep login credentials confidential and tell your administrator if you suspect unauthorised access.</li>
          <li>Provide accurate information in onboarding and finance workflows.</li>
        </ul>
      </section>

      <section>
        <h2>Data handling — tenant vs custodian</h2>
        <p>
          Each DSP tenant is responsible for how it uses applicant and driver data within its organisation.
          The platform custodian operates the shared Supabase and Vercel project that hosts the application
          and stores data for multiple tenants under technical controls (including row-level security where
          configured). Details of processing are in the{" "}
          <Link to="/privacy-policy" className="underline">Privacy Policy</Link>.
        </p>
      </section>

      <section>
        <h2>Liability</h2>
        <p>
          The service is provided as-is for operational use. To the extent permitted by law, the custodian
          and hosting providers are not liable for indirect or consequential loss, downtime caused by
          third-party subprocessors (including Supabase and Vercel), or content uploaded by users. Nothing
          in these terms excludes liability that cannot be excluded by law.
        </p>
      </section>

      <section>
        <h2>Termination</h2>
        <p>
          Accounts or tenant access may end when your organisation stops using the service, when an
          administrator deactivates a user, or when misuse occurs. When access ends, personal data is
          handled according to the Privacy Policy and any erasure requests submitted via{" "}
          <Link to="/data-request" className="underline">Data Request</Link>.
        </p>
      </section>

      <section>
        <h2>Related notices</h2>
        <p>
          See also the <Link to="/privacy-policy" className="underline">Privacy Policy</Link> and{" "}
          <Link to="/cookie-policy" className="underline">Cookie Policy</Link>.
        </p>
      </section>
    </LegalDocumentLayout>
  );
}
