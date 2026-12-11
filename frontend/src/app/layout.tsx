import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "highlight.js/styles/github-dark.css";

export const metadata: Metadata = { title: "Project Assistant" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
