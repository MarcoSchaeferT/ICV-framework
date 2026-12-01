"use client";

import { useEffect } from "react";
import PDBUploadForm from "@/components/UploadPDB";
import MdxLayout from "@/mdx-layout";
import { useLocale, useTranslations } from "next-intl";
import { MDXContentProvider } from "@messages/markdown/MDXContentProvider";
import { Link } from "@/i18n/routing";
import { CurveArray } from "iconoir-react";
import { useUIContext } from "@/components/contexts/UIContext";
import { Group } from "@messages/navbarContent";

/** Returns the localized PDB structure upload page and format requirements. */
export default function UploadPDBPage() {
  const t = useTranslations("page_upload_pdb");
  const locale = useLocale();
  const { setSidebarSelection } = useUIContext();

  useEffect(() => {
    setSidebarSelection((prev) =>
      prev.group === Group.molVis ? prev : { ...prev, group: Group.molVis }
    );
  }, [setSidebarSelection]);

  const MDX_content = (MDXContentProvider[locale] ?? MDXContentProvider.en).pages.UploadPDB.requirements;

  return (
    <div className="min-h-[75vh] flex flex-col bg-gray-100">
      <div className="flex mt-50 items-center justify-center bg-gray-100 p-4 mb-1">
        <PDBUploadForm />
      </div>

      {/* Link to the 3D Molecular View */}
      <div className="flex items-center justify-center bg-gray-100 p-19">
        <Link
          href="/molVis"
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-10 py-4.5 text-lg font-medium text-white shadow hover:bg-blue-700 transition-colors"
        >
          <CurveArray className="h-5 w-5" />
          {t("openMolVis")}
        </Link>
      </div>

      <div className="flex items-center justify-center bg-gray-100 p-4">
        <div className="w-full max-w-4xl rounded-lg bg-white p-6 shadow-lg md:p-8">
          <div className="flex flex-col items-center gap-8">
            <div className="w-full max-w-3xl">
              <MdxLayout>
                <MDX_content />
              </MdxLayout>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
