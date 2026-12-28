"use client";

import ErrorPage from "./error";
import "./globals.css";

/** The same page, for a failure in the outermost layout. */
export default function GlobalError(props: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong</title>
        <ErrorPage {...props} />
      </body>
    </html>
  );
}
