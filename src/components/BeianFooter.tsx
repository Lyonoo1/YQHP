import React from 'react';

export const ICP_BEIAN_NUMBER = '鲁ICP备2026023981号-2';
export const ICP_BEIAN_URL = 'https://beian.miit.gov.cn/';

interface BeianFooterProps {
  className?: string;
}

export const BeianFooter: React.FC<BeianFooterProps> = ({ className = '' }) => {
  return (
    <footer
      data-testid="icp-beian-footer"
      className={`beian-footer shrink-0 text-center select-none ${className}`}
    >
      <a
        href={ICP_BEIAN_URL}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="icp-beian-link"
        className="inline-flex items-center justify-center px-2 py-0.5 rounded text-[11px] font-normal leading-none tracking-[0.01em] text-[#9CA3AF] hover:text-[#6B7280] active:text-[#6B7280] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C60100]/25"
      >
        {ICP_BEIAN_NUMBER}
      </a>
    </footer>
  );
};
