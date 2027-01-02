import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import './responsive-stabilization.css';
import './module-workspaces.css';
import './sidebar-overlap-fix.css';
import './visual-modernization.css';

export const metadata: Metadata = {
  title: 'Document Control | Trace QMS',
  description: 'Secure laboratory document control and quality management workspace',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
