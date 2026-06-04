import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vending Ventures — Operator Console",
  description: "Fleet, inventory, and sales for the best vending machines on the planet.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav className="nav">
          <Link href="/" className="nav-brand">
            🥤 Vending Ventures
          </Link>
          <div className="nav-links">
            <Link href="/">Fleet</Link>
            <Link href="/restock">Restock</Link>
            <Link href="/products">Products</Link>
            <Link href="/analytics">Analytics</Link>
          </div>
        </nav>
        {children}
      </body>
    </html>
  );
}
