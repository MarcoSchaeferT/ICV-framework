import MdxLayout from '@/mdx-layout';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';

/**
 * Renders the localized quick documentation on the server.
 *
 * @param props - Asynchronous locale route parameter.
 * @returns The original ICV documentation reading surface and localized MDX content.
 */
export default async function DocumentationPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const Content = MDXContentProvider[locale].FullDocu.fullDocu;
  const t = await getTranslations('page_docs');

  return (
    <div className="mt-6 flex items-center justify-center">
      <div className="min-w-4xl max-w-7xl justify-center">
        <div className="z-1000 overflow-y-auto rounded-lg border-4 border-gray-200 bg-white p-4 shadow-lg">
          <div className="mx-6 flex flex-row gap-4">
            <MdxLayout>
              <h1 className="mb-4 text-2xl font-bold">{t.rich('heading')}</h1>
              <Content />
            </MdxLayout>
          </div>
        </div>
      </div>
    </div>
  );
}
