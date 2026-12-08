import { Link } from "react-router-dom";
import LegalDocumentLayout from "@/components/LegalDocumentLayout";

export default function CookiePolicy() {
  return (
    <LegalDocumentLayout title="Cookie Policy">
      <section>
        <h2>Essential cookies only</h2>
        <p>
          This DSP driver app uses only essential cookies and similar storage needed for sign-in
          sessions and security (for example, keeping you authenticated via Supabase Auth). These are
          required for the service to work.
        </p>
      </section>

      <section>
        <h2>No non-essential cookies</h2>
        <p>
          We do not set advertising, analytics, or other non-essential cookies as part of the core
          product described in this notice. Because only essential cookies are used for the service,
          a cookie consent banner is not required for those essential session cookies.
        </p>
      </section>

      <section>
        <h2>Managing cookies</h2>
        <p>
          You can clear site data in your browser at any time. Doing so may sign you out and require
          you to log in again.
        </p>
      </section>

      <section>
        <h2>More information</h2>
        <p>
          Personal data processing is described in the{" "}
          <Link to="/privacy-policy" className="underline">Privacy Policy</Link>. Service rules are in
          the <Link to="/terms-of-service" className="underline">Terms of Service</Link>.
        </p>
      </section>
    </LegalDocumentLayout>
  );
}
