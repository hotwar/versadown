/** The monochrome product mark used by the v009 workspace. Native icons retain their theme artwork. */
export function BrandMark({ size = 29 }: { size?: number }) {
  return <svg className="vd-brand-mark" aria-hidden="true" focusable="false" width={size} height={size} viewBox="150 120 724 784" fill="currentColor">
    <path fillRule="evenodd" d="M476.616 143.309Q512 122.880 547.384 143.309L813.604 297.011Q848.988 317.440 848.988 358.298V665.702Q848.988 706.560 813.604 726.989L547.384 880.691Q512 901.120 476.616 880.691L210.396 726.989Q175.012 706.560 175.012 665.702V358.298Q175.012 317.440 210.396 297.011ZM333.396 492.544L512 595.661 690.604 492.544V408.883L512 512 333.396 408.883ZM333.396 644.301L512 747.418 690.604 644.301V560.640L512 663.757 333.396 560.640Z" />
  </svg>;
}
