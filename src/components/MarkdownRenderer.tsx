import React from 'react';
import ReactMarkdown from 'react-markdown';
import ImageWrapper from './ImageWrapper';
import { detectPlatformEnvironment, isSafeHttpUrl, openExternalUrl } from '../utils/platform';

interface MarkdownRendererProps {
  content: string;
  isR18?: boolean;
}

export default function MarkdownRenderer({ content, isR18 = false }: MarkdownRendererProps) {
  return (
    <div className="markdown-body prose max-w-none text-gray-800 leading-relaxed break-words [overflow-wrap:anywhere] min-w-0 w-full">
      <ReactMarkdown
        components={{
          img: ({ node, ...props }) => (
            <span className="block my-6 text-center max-w-full overflow-hidden">
              <ImageWrapper
                src={props.src || ''}
                alt={props.alt || ''}
                isR18={isR18}
                className="mx-auto rounded-2xl max-w-full h-auto object-contain shadow-xs border border-gray-150/80 max-h-[550px] transition-all hover:shadow-sm"
                placeholderClassName="mx-auto rounded-2xl max-w-full min-h-[120px] max-h-[550px]"
                style={{ imageRendering: 'auto' }}
              />
              {props.alt && (
                <span className="block text-[11px] text-gray-400 mt-2 font-medium break-words">
                  {props.alt}
                </span>
              )}
            </span>
          ),
          p: ({ node, children, ...props }) => (
            <p className="my-4 leading-relaxed break-words [overflow-wrap:anywhere]" {...props}>
              {children}
            </p>
          ),
          pre: ({ node, children, ...props }) => (
            <pre className="overflow-x-auto max-w-full rounded-xl bg-zinc-900 text-zinc-100 p-4 my-4 text-xs font-mono border border-zinc-800" {...props}>
              {children}
            </pre>
          ),
          code: ({ node, inline, className, children, ...props }: any) => {
            if (inline) {
              return (
                <code className="bg-gray-100 text-indigo-700 px-1.5 py-0.5 rounded-md font-mono text-xs break-all font-semibold" {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code className="font-mono text-xs break-all" {...props}>
                {children}
              </code>
            );
          },
          table: ({ node, children, ...props }) => (
            <div className="w-full overflow-x-auto my-6 rounded-xl border border-gray-200 shadow-3xs">
              <table className="min-w-full divide-y divide-gray-200 text-left text-xs" {...props}>
                {children}
              </table>
            </div>
          ),
          a: ({ node, children, href, onClick, ...props }) => {
            const safeHref = typeof href === 'string' && isSafeHttpUrl(href) ? href : undefined;
            return (
              <a
                className="text-indigo-600 hover:text-indigo-700 underline font-medium break-all"
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  onClick?.(e);
                  if (!safeHref) {
                    e.preventDefault();
                    return;
                  }
                  const env = detectPlatformEnvironment();
                  if (env.isNativeApp || env.isDesktopApp) {
                    e.preventDefault();
                    void openExternalUrl(safeHref);
                  }
                }}
                {...props}
              >
                {children}
              </a>
            );
          }
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
