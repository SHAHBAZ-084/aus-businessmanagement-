import React, { useEffect, useRef, useState } from 'react';
import {
  PAYSLIP_PAGE_HEIGHT_PX,
  PAYSLIP_PAGE_WIDTH_PX,
  wrapPrintHtml,
} from '../../shared/printHtml';

/** Renders the same A4 payslip document as Print and PDF, scaled only to fit. */
export function PayslipA4Preview({ html }: { html: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(1);
  const [pageHeight, setPageHeight] = useState(PAYSLIP_PAGE_HEIGHT_PX);
  const doc = wrapPrintHtml(html);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const update = () => {
      const width = host.clientWidth || PAYSLIP_PAGE_WIDTH_PX;
      setScale(Math.min(1, width / PAYSLIP_PAGE_WIDTH_PX));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={hostRef} style={{ width: '100%' }}>
      <div
        style={{
          width: PAYSLIP_PAGE_WIDTH_PX * scale,
          height: pageHeight * scale,
          overflow: 'hidden',
        }}
      >
        <iframe
          ref={frameRef}
          title="Payslip"
          srcDoc={doc}
          onLoad={() => {
            const frameDoc = frameRef.current?.contentDocument;
            if (!frameDoc) return;
            const height = Math.max(
              PAYSLIP_PAGE_HEIGHT_PX,
              frameDoc.documentElement.scrollHeight,
              frameDoc.body?.scrollHeight || 0
            );
            setPageHeight(height);
          }}
          style={{
            width: PAYSLIP_PAGE_WIDTH_PX,
            height: pageHeight,
            border: 0,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            background: '#fff',
            overflow: 'hidden',
          }}
        />
      </div>
    </div>
  );
}
