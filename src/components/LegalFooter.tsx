import { Link } from "react-router-dom";

/** Shared footer links to legal notices — no cookie consent banner. */
export default function LegalFooter() {
  return (
    <footer className="w-full min-w-0 border-t border-border bg-background/80 px-4 py-4 text-center text-xs text-muted-foreground sm:px-6">
      <nav className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <Link to="/privacy-policy" className="underline-offset-2 hover:text-foreground hover:underline">
          Privacy Policy
        </Link>
        <Link to="/terms-of-service" className="underline-offset-2 hover:text-foreground hover:underline">
          Terms of Service
        </Link>
        <Link to="/cookie-policy" className="underline-offset-2 hover:text-foreground hover:underline">
          Cookie Policy
        </Link>
        <Link to="/data-request" className="underline-offset-2 hover:text-foreground hover:underline">
          Data Request
        </Link>
      </nav>
    </footer>
  );
}
