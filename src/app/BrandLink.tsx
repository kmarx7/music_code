import Link from "next/link";
import { PRODUCT_NAME } from "./brand";

/** The logo: mark only. Decorative, because the product name or the link text always stands next to it. */
export function BrandMark({ size }: { size: number }) {
  // eslint-disable-next-line @next/next/no-img-element -- small static SVG mark; next/image adds nothing here
  return <img src="/icon.svg" alt="" width={size} height={size} style={{ display: "block", flex: "none" }} />;
}

/** Logo with the product name, linking home. Top left of every page except the editor, which guards leaving itself. */
export function BrandLink() {
  return <Link href="/" className="hb-brand"><BrandMark size={32} /><span>{PRODUCT_NAME}</span></Link>;
}
