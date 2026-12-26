import { ClientApp } from "./ClientApp";

// The app is one page that routes in the browser (React Router): every path of the app is this page.
// The static build writes it once (index.html); the host sends any app path to it (.htaccess, nginx, 404.html).
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ slug: [] as string[] }];
}

export default function Page() {
  return <ClientApp />;
}
