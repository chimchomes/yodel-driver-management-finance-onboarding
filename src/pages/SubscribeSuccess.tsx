import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function SubscribeSuccess() {
  useEffect(() => {
    try {
      sessionStorage.removeItem("paid_signup_admin");
    } catch {
      /* ignore */
    }
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Payment received</CardTitle>
          <CardDescription>
            Your payment was received. Sign in with the temporary password you chose before checkout. You will be asked
            to change it on first login.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild className="w-full">
            <Link to="/login">Go to login</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
