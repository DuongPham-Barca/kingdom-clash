import type { Metadata } from 'next';
import './style.css';

export const metadata: Metadata = { title: 'Kingdom Clash · Operator', description: 'Bảng điều khiển trận Kingdom Clash' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="vi"><body>{children}</body></html>;
}
