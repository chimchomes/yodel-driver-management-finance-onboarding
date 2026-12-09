import { Link } from "react-router-dom";
import LegalDocumentLayout from "@/components/LegalDocumentLayout";

export default function PrivacyPolicy() {
  return (
    <LegalDocumentLayout title="Privacy Policy">
      <section>
        <h2>Who we are</h2>
        <p>
          This notice explains how personal data is handled when you use the DSP driver app (accounts,
          driver onboarding, invoices, and related services) hosted for delivery service partner tenants.
          The platform custodian operates a shared Supabase and Vercel project that holds tenant data.
          Replace this contact with your live privacy contact:{" "}
          <span className="font-medium text-foreground">privacy@example.com</span>.
        </p>
      </section>

      <section>
        <h2>What we collect</h2>
        <ul>
          <li>
            <strong>Accounts (Supabase Auth):</strong> email address and password hashes (passwords are
            never stored in plain text).
          </li>
          <li>
            <strong>Onboarding applications:</strong> driver personal details, contact and address data,
            licence / right-to-work information, and uploaded documents.
          </li>
          <li>
            <strong>Finance operations:</strong> invoice records and uploaded invoice files in storage,
            plus related payslip and adjustment data used to run pay.
          </li>
          <li>
            <strong>Sessions / cookies:</strong> essential sign-in and security session data needed to keep
            you logged in. See the <Link to="/cookie-policy" className="underline">Cookie Policy</Link>.
          </li>
        </ul>
      </section>

      <section>
        <h2>Why we process data</h2>
        <p>
          We process this data to provide the DSP driver app for tenants: create and secure accounts,
          complete driver onboarding, store documents, process invoices and payslips, and handle GDPR
          data requests.
        </p>
      </section>

      <section>
        <h2>Lawful basis</h2>
        <p>
          Processing for onboarding applications and ongoing use of the service is primarily based on{" "}
          <strong>contract</strong> (taking steps at your request before entering a contract, and
          performing the service). Where required, we may also rely on legitimate interests or consent
          for specific optional processing. You can exercise your rights via the{" "}
          <Link to="/data-request" className="underline">Data Request</Link> form.
        </p>
      </section>

      <section>
        <h2>Retention</h2>
        <p>
          Account, onboarding, invoice, and document data are kept only as long as needed to provide the
          service to the tenant and to meet legal or accounting obligations. When a tenant or account
          ends, data is deleted or anonymised through the operational erasure process, unless a longer
          period is required by law.
        </p>
        <p>
          Inactive users are deleted 90 days after being set to inactive. The deletion process is
          anonymisation of personal data. Transactional data is kept in anonymised form for reporting,
          legal, and accounting purposes.
        </p>
        <p>
          During erasure, activity logs are anonymised in place rather than deleted: the email address
          is swapped to a placeholder, the IP address and user agent are wiped, and the user ID is
          nulled. GDPR request and event records are kept as compliance audit evidence and grow during
          erasure as new audit rows are appended. One audit link row still holds the original requester
          email and subject user ID, with no automatic purge window coded.
        </p>
        <p>
          Platform logs outside Postgres (authentication, API, storage, and edge function logs) cannot
          be touched by the erasure function and expire on Supabase&apos;s own retention schedule.
          Database backups roll off after 90 days, as noted in the erasure confirmation email.
        </p>
      </section>

      <section>
        <h2>Subprocessors / who data is shared with</h2>
        <ul>
          <li>
            <strong>Supabase</strong> — authentication, database, file storage, and edge functions.
          </li>
          <li>
            <strong>Vercel</strong> — hosting and delivery of the web application.
          </li>
          <li>
            <strong>Email delivery provider</strong> (configured for the installation, e.g. Resend) — for
            verification and GDPR completion emails where enabled.
          </li>
        </ul>
        <p>
          Tenant administrators for your company can also access data that belongs to their tenant under
          role-based access controls.
        </p>
      </section>

      <section>
        <h2>Your rights</h2>
        <p>Depending on applicable law, you may request:</p>
        <ul>
          <li>Access (a copy of your data)</li>
          <li>Erasure (deletion)</li>
          <li>Rectification (correction)</li>
          <li>Restriction of processing</li>
          <li>Objection to processing</li>
          <li>Portability and other rights listed on the Data Request form</li>
        </ul>
        <p>
          Submit a request through <Link to="/data-request" className="underline">/data-request</Link>.
          Tenant admins fulfil requests for their company; the platform custodian supports the shared
          infrastructure.
        </p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>
          For privacy questions about this installation, contact the platform custodian at{" "}
          <span className="font-medium text-foreground">privacy@example.com</span> (update for your
          deployment) or use the Data Request form for rights requests directed to your company.
        </p>
      </section>
    </LegalDocumentLayout>
  );
}
