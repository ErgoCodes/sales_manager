/** The bag with three rising bars of the app icon, in the current text colour. Same shape as `app/icon.svg`. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="324 328 1400 1400" fill="currentColor" className={className}>
      <path
        fillRule="evenodd"
        d="M532 1701.5A75 75 0 0 1 457 1620L528 761A58 58 0 0 1 586 707.5H729.5V650A294.5 294.5 0 0 1 1318.5 650V707.5H1462A58 58 0 0 1 1520 761L1591 1620A75 75 0 0 1 1516 1701.5H1384.5V1010A31 31 0 0 0 1353.5 979H1234.5A31 31 0 0 0 1203.5 1010V1701.5H1114.5V1190.5A31 31 0 0 0 1083.5 1159.5H964.5A31 31 0 0 0 933.5 1190.5V1701.5H844.5V1371.5A31 31 0 0 0 813.5 1340.5H694.5A31 31 0 0 0 663.5 1371.5V1701.5ZM819.5 707.5H1228.5V650A204.5 204.5 0 0 0 819.5 650Z"
      />
      <path fillOpacity={0.5} d="M1203.5 1701.5V1010A31 31 0 0 1 1234.5 979H1353.5A31 31 0 0 1 1384.5 1010V1701.5Z" />
    </svg>
  );
}
