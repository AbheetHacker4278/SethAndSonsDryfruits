import { Fragment } from 'react';
import { motion, useReducedMotion } from 'motion/react';

interface HollowGlowHeadingProps {
  text: string;
  subtitleLine?: string;
  subtitleClassName?: string;
  className?: string;
  framed?: boolean;
  align?: 'center' | 'left';
  maxWidthClass?: string;
}

function CompassOrnamentRule({ align = 'center' }: { align?: 'center' | 'left' }) {
  const prefersReducedMotion = useReducedMotion();

  if (align === 'left') {
    return (
      <motion.div
        aria-hidden="true"
        initial={prefersReducedMotion ? false : { opacity: 0, scaleX: 0.75 }}
        whileInView={{ opacity: 1, scaleX: 1 }}
        viewport={{ once: true, margin: '-20px' }}
        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        style={{ transformOrigin: 'left center' }}
        className="flex items-center gap-3 w-full max-w-[460px] select-none"
      >
        <svg viewBox="0 0 28 28" width="22" height="22" fill="none" className="shrink-0">
          <path
            d="M14 2L17.2 10.8L26 14L17.2 17.2L14 26L10.8 17.2L2 14L10.8 10.8L14 2Z"
            stroke="var(--rh-accent-primary)"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="14" cy="14" r="1.6" fill="var(--rh-accent-primary)" />
        </svg>
        <div
          className="h-[1.5px] flex-1 rounded-full"
          style={{
            background:
              'linear-gradient(90deg, var(--rh-accent-primary) 0%, color-mix(in srgb, var(--rh-accent-primary) 55%, transparent) 60%, transparent 100%)',
          }}
        />
      </motion.div>
    );
  }

  return (
    <motion.div
      aria-hidden="true"
      initial={prefersReducedMotion ? false : { opacity: 0, scaleX: 0.72 }}
      whileInView={{ opacity: 1, scaleX: 1 }}
      viewport={{ once: true, margin: '-20px' }}
      transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      className="flex items-center justify-center gap-3.5 w-full max-w-[680px] mx-auto select-none"
    >
      <div
        className="h-[1.5px] flex-1 rounded-full"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--rh-accent-primary) 55%, transparent) 38%, var(--rh-accent-primary) 100%)',
        }}
      />
      <svg viewBox="0 0 28 28" width="24" height="24" fill="none" className="shrink-0">
        <path
          d="M14 1.5L17.4 10.6L26.5 14L17.4 17.4L14 26.5L10.6 17.4L1.5 14L10.6 10.6L14 1.5Z"
          stroke="var(--rh-accent-primary)"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M14 5.5V22.5M5.5 14H22.5"
          stroke="var(--rh-accent-primary)"
          strokeOpacity="0.45"
          strokeWidth="1"
        />
        <circle cx="14" cy="14" r="1.5" fill="var(--rh-accent-primary)" />
      </svg>
      <div
        className="h-[1.5px] flex-1 rounded-full"
        style={{
          background:
            'linear-gradient(90deg, var(--rh-accent-primary) 0%, color-mix(in srgb, var(--rh-accent-primary) 55%, transparent) 62%, transparent 100%)',
        }}
      />
    </motion.div>
  );
}

/**
 * Renders bold hollow small-caps typography framed between brass compass filigree rules,
 * where each separate word glows with a warm brown outlined border on hover.
 */
export default function HollowGlowHeading({
  text,
  subtitleLine,
  subtitleClassName = '',
  className = '',
  framed = false,
  align = 'center',
  maxWidthClass = '',
}: HollowGlowHeadingProps) {
  const renderWords = (line: string, extraClass = '') => {
    const tokens = line.trim().split(/\s+/);
    return (
      <span className={`rh-hollow-heading ${extraClass}`}>
        {tokens.map((word, index) => (
          <Fragment key={`${word}-${index}`}>
            {index > 0 ? ' ' : ''}
            <span className="rh-hollow-word">{word}</span>
          </Fragment>
        ))}
      </span>
    );
  };

  const headingTokens = (
    <>
      {renderWords(text, className)}
      {subtitleLine && (
        <span className={`block mt-1 ${subtitleClassName}`}>
          {renderWords(subtitleLine)}
        </span>
      )}
    </>
  );

  if (!framed) {
    return headingTokens;
  }

  return (
    <span className={`block space-y-3.5 sm:space-y-4 ${maxWidthClass}`}>
      <CompassOrnamentRule align={align} />
      <span className="block">{headingTokens}</span>
      <CompassOrnamentRule align={align} />
    </span>
  );
}
