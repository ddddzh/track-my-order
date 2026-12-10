import { useI18n } from '../../i18n';

export function PickerFolderGuideSvg({ folderName = 'Applications' }: { folderName?: string }) {
  const { dict } = useI18n();
  const displayFolder = folderName.trim().slice(0, 22) || 'Applications';

  return (
    <div className="rounded-2xl bg-[#F2F2F7] p-3 ring-1 ring-black/[0.05]">
      <style>{`
        @keyframes tmoPickerCursor {
          0%, 10% { transform: translate(128px, 68px); }
          22%, 44% { transform: translate(128px, 68px); }
          62%, 90% { transform: translate(352px, 108px); }
          100% { transform: translate(128px, 68px); }
        }
        @keyframes tmoFolderClickPulse {
          0%, 18% { opacity: 0; transform: scale(0.6); }
          24% { opacity: 0.85; transform: scale(1); }
          38%, 100% { opacity: 0; transform: scale(1.55); }
        }
        @keyframes tmoSelectClickPulse {
          0%, 64% { opacity: 0; transform: scale(0.6); }
          70% { opacity: 0.9; transform: scale(1); }
          86%, 100% { opacity: 0; transform: scale(1.55); }
        }
        @keyframes tmoFolderRowHighlight {
          0%, 20% { fill: #F7F7FA; stroke: #E5E5EA; }
          24%, 92% { fill: #EBF4FF; stroke: #007AFF; }
          100% { fill: #F7F7FA; stroke: #E5E5EA; }
        }
        @keyframes tmoSelectBtnPress {
          0%, 67%, 78%, 100% { transform: scale(1); }
          72% { transform: scale(0.95); }
        }
      `}</style>

      <div className="mb-2 text-[12px] font-semibold text-[#1C1C1E]">
        {dict.svgGuide.pickerTitle}
      </div>

      <svg
        viewBox="0 0 420 136"
        className="block h-auto w-full rounded-xl bg-white ring-1 ring-black/[0.06]"
        role="img"
        aria-label={dict.svgGuide.pickerTitle}
      >
        {/* Window Header */}
        <rect x="0" y="0" width="420" height="28" rx="10" fill="#FAFAFC" />
        <line x1="0" y1="28" x2="420" y2="28" stroke="#E5E5EA" strokeWidth="1" />
        <circle cx="14" cy="14" r="3.5" fill="#E5E5EA" />
        <circle cx="25" cy="14" r="3.5" fill="#E5E5EA" />
        <text x="38" y="18" fill="#6E6E73" fontSize="11" fontWeight="600">
          Google Drive
        </text>

        {/* Unselected Folder Row */}
        <rect x="14" y="36" width="392" height="22" rx="6" fill="#F7F7FA" />
        <rect x="22" y="42" width="12" height="9" rx="2" fill="#C7C7CC" />
        <text x="40" y="51" fill="#8E8E93" fontSize="11">
          Photos
        </text>

        {/* Target Folder Row (Animated single-click highlight) */}
        <rect
          x="14"
          y="63"
          width="392"
          height="26"
          rx="7"
          strokeWidth="1.5"
          style={{ animation: 'tmoFolderRowHighlight 4.8s ease-in-out infinite' }}
        />
        <rect x="22" y="71" width="13" height="10" rx="2" fill="#FF9500" />
        <text x="41" y="80" fill="#1C1C1E" fontSize="11.5" fontWeight="700">
          {displayFolder}
        </text>

        {/* Bottom Picker Action Bar */}
        <rect x="256" y="99" width="64" height="24" rx="6" fill="#F2F2F7" />
        <text x="288" y="115" textAnchor="middle" fill="#6E6E73" fontSize="11" fontWeight="500">
          {dict.svgGuide.pickerCancelBtn}
        </text>

        <g
          style={{
            transformOrigin: '366px 111px',
            animation: 'tmoSelectBtnPress 4.8s ease-in-out infinite',
          }}
        >
          <rect x="326" y="99" width="80" height="24" rx="6" fill="#007AFF" />
          <text x="366" y="115" textAnchor="middle" fill="#FFFFFF" fontSize="11" fontWeight="700">
            {dict.svgGuide.pickerSelectBtn}
          </text>
        </g>

        {/* Click Ripples */}
        <circle
          cx="132"
          cy="76"
          r="11"
          fill="none"
          stroke="#007AFF"
          strokeWidth="1.8"
          style={{
            transformOrigin: '132px 76px',
            animation: 'tmoFolderClickPulse 4.8s ease-out infinite',
          }}
        />
        <circle
          cx="356"
          cy="113"
          r="12"
          fill="none"
          stroke="#007AFF"
          strokeWidth="2"
          style={{
            transformOrigin: '356px 113px',
            animation: 'tmoSelectClickPulse 4.8s ease-out infinite',
          }}
        />

        {/* Animated Cursor Pointer */}
        <g style={{ animation: 'tmoPickerCursor 4.8s cubic-bezier(0.4, 0, 0.2, 1) infinite' }}>
          <polygon
            points="0,0 0,16 4.6,12.2 8.2,18.5 11.2,17 7.6,10.6 13,10"
            fill="#1C1C1E"
            stroke="#FFFFFF"
            strokeWidth="1.3"
          />
        </g>
      </svg>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] font-medium text-[#48484A]">
        <span>{dict.svgGuide.pickerStep1}</span>
        <span className="text-[#007AFF]">{dict.svgGuide.pickerStep2}</span>
      </div>
    </div>
  );
}

export function FolderBundlePreviewSvg({
  folderName,
  parentPath,
}: {
  folderName: string;
  parentPath: string;
}) {
  const { dict } = useI18n();
  const cleanFolder = folderName.trim().slice(0, 22) || 'Track-My-Order';
  const cleanParent = parentPath.trim().slice(0, 32) || 'My Drive / Applications';

  const imagesSubtitle = dict.svgGuide.bundleImagesLabel.replace(/^images\/\s*/i, '');
  const attSubtitle = dict.svgGuide.bundleAttLabel.replace(/^attachments\/\s*/i, '');

  return (
    <div className="rounded-2xl bg-[#F2F2F7] p-3 ring-1 ring-black/[0.05]">
      <style>{`
        @keyframes tmoBundleCardIn {
          0%, 8% { opacity: 0.45; transform: translateY(4px); }
          25%, 88% { opacity: 1; transform: translateY(0); }
          100% { opacity: 0.45; transform: translateY(4px); }
        }
      `}</style>

      <svg
        viewBox="0 0 460 134"
        className="block h-auto w-full rounded-xl bg-white ring-1 ring-black/[0.06]"
        role="img"
        aria-label={cleanFolder}
      >
        {/* Outer Parent Breadcrumb */}
        <text x="16" y="22" fill="#8E8E93" fontSize="11" fontWeight="500">
          {cleanParent} /
        </text>

        {/* Self-Contained Dedicated Folder Container */}
        <rect
          x="12"
          y="30"
          width="436"
          height="92"
          rx="11"
          fill="#F5F9FF"
          stroke="#007AFF"
          strokeOpacity="0.45"
          strokeWidth="1.4"
        />
        <rect x="24" y="41" width="14" height="11" rx="2.5" fill="#FF9500" />
        <text x="44" y="51" fill="#1C1C1E" fontSize="12" fontWeight="700">
          {cleanFolder}/
        </text>

        {/* 3 Auto-Organized Items Inside (2-line stacked labels prevent any clipping) */}
        <g style={{ animation: 'tmoBundleCardIn 4.2s ease-in-out infinite' }}>
          <rect
            x="24"
            y="62"
            width="130"
            height="48"
            rx="8"
            fill="#FFFFFF"
            stroke="#E5E5EA"
            strokeWidth="1"
          />
          <circle cx="36" cy="79" r="4" fill="#34C759" />
          <text x="45" y="83" fill="#1C1C1E" fontSize="11" fontWeight="700">
            Google Sheet
          </text>
          <text x="34" y="100" fill="#6E6E73" fontSize="10" fontWeight="500">
            {dict.svgGuide.bundleSheetLabel}
          </text>
        </g>

        <g style={{ animation: 'tmoBundleCardIn 4.2s ease-in-out 0.25s infinite' }}>
          <rect
            x="165"
            y="62"
            width="130"
            height="48"
            rx="8"
            fill="#FFFFFF"
            stroke="#E5E5EA"
            strokeWidth="1"
          />
          <circle cx="177" cy="79" r="4" fill="#5856D6" />
          <text x="186" y="83" fill="#1C1C1E" fontSize="11" fontWeight="700">
            images/
          </text>
          <text x="175" y="100" fill="#6E6E73" fontSize="10" fontWeight="500">
            {imagesSubtitle}
          </text>
        </g>

        <g style={{ animation: 'tmoBundleCardIn 4.2s ease-in-out 0.5s infinite' }}>
          <rect
            x="306"
            y="62"
            width="130"
            height="48"
            rx="8"
            fill="#FFFFFF"
            stroke="#E5E5EA"
            strokeWidth="1"
          />
          <circle cx="318" cy="79" r="4" fill="#007AFF" />
          <text x="327" y="83" fill="#1C1C1E" fontSize="11" fontWeight="700">
            attachments/
          </text>
          <text x="316" y="100" fill="#6E6E73" fontSize="10" fontWeight="500">
            {attSubtitle}
          </text>
        </g>
      </svg>
    </div>
  );
}

export function SharedUnlockGuideSvg({ dbName }: { dbName?: string }) {
  const { dict } = useI18n();
  const baseName = (dbName || 'Track-My-Order').trim().slice(0, 18);

  return (
    <div className="mt-3 rounded-2xl bg-[#F2F2F7] p-3 ring-1 ring-black/[0.05]">
      <style>{`
        @keyframes tmoUnlockCursor {
          0%, 10% { transform: translate(26px, 46px); }
          30%, 50% { transform: translate(26px, 74px); }
          70%, 92% { transform: translate(352px, 108px); }
          100% { transform: translate(26px, 46px); }
        }
        @keyframes tmoUnlockCheck2 {
          0%, 26% { fill: #FFFFFF; stroke: #C7C7CC; }
          32%, 95% { fill: #007AFF; stroke: #007AFF; }
          100% { fill: #FFFFFF; stroke: #C7C7CC; }
        }
      `}</style>

      <div className="mb-2 text-[12px] font-semibold text-[#1C1C1E]">
        {dict.svgGuide.unlockTitle}
      </div>

      <svg
        viewBox="0 0 420 134"
        className="block h-auto w-full rounded-xl bg-white ring-1 ring-black/[0.06]"
        role="img"
        aria-label={dict.svgGuide.unlockTitle}
      >
        <rect x="0" y="0" width="420" height="26" rx="10" fill="#FAFAFC" />
        <line x1="0" y1="26" x2="420" y2="26" stroke="#E5E5EA" strokeWidth="1" />
        <text x="16" y="17" fill="#6E6E73" fontSize="11" fontWeight="600">
          Google Drive
        </text>

        {/* Row 1: Shared Database Sheet (Checked) */}
        <rect
          x="14"
          y="34"
          width="392"
          height="24"
          rx="6"
          fill="#EBF4FF"
          stroke="#007AFF"
          strokeWidth="1.2"
        />
        <rect x="22" y="40" width="12" height="12" rx="3" fill="#007AFF" />
        <path
          d="M25 46l2.2 2.2 4.2-4.4"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <text x="42" y="50" fill="#1C1C1E" fontSize="11" fontWeight="700">
          {baseName} (DB)
        </text>

        {/* Row 2: Shared Folder (Animated Check) */}
        <rect x="14" y="64" width="392" height="24" rx="6" fill="#F5F9FF" />
        <rect
          x="22"
          y="70"
          width="12"
          height="12"
          rx="3"
          strokeWidth="1.2"
          style={{ animation: 'tmoUnlockCheck2 4.8s ease-in-out infinite' }}
        />
        <path
          d="M25 76l2.2 2.2 4.2-4.4"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <text x="42" y="80" fill="#1C1C1E" fontSize="11" fontWeight="600">
          {baseName}/
        </text>

        {/* Bottom Select CTA */}
        <rect x="326" y="98" width="80" height="24" rx="6" fill="#007AFF" />
        <text x="366" y="114" textAnchor="middle" fill="#FFFFFF" fontSize="11" fontWeight="700">
          {dict.svgGuide.pickerSelectBtn}
        </text>

        {/* Cursor */}
        <g style={{ animation: 'tmoUnlockCursor 4.8s cubic-bezier(0.4, 0, 0.2, 1) infinite' }}>
          <polygon
            points="0,0 0,16 4.6,12.2 8.2,18.5 11.2,17 7.6,10.6 13,10"
            fill="#1C1C1E"
            stroke="#FFFFFF"
            strokeWidth="1.3"
          />
        </g>
      </svg>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] font-medium text-[#48484A]">
        <span>{dict.svgGuide.unlockStep1}</span>
        <span className="text-[#007AFF]">{dict.svgGuide.unlockStep2}</span>
      </div>
    </div>
  );
}
