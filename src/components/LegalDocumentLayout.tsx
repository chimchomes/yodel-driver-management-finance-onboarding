import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

interface LegalDocumentLayoutProps {
  title: string;
  children: React.ReactNode;
}

export default function LegalDocumentLayout({ title, children }: LegalDocumentLayoutProps) {
  return (
    <div className="min-h-screen min-w-0 w-full max-w-[100vw] overflow-x-hidden bg-background px-4 py-8 sm:px-6 sm:py-10">
      <article className="mx-auto w-full max-w-3xl min-w-0 space-y-6">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link to="/login">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to login
          </Link>
        </Button>
        <header className="space-y-2 border-b border-border pb-4">
          <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{title}</h1>
          <p className="text-sm text-muted-foreground">
            DSP driver app — for informational purposes. Not legal advice. Update contact details for your installation.
          </p>
        </header>
        <div className="space-y-6 text-sm leading-relaxed text-foreground sm:text-base [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-bold [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5 [&_p]:text-muted-foreground [&_p]:text-foreground/90">
          {children}
        </div>
      </article>
    </div>
  );
}
