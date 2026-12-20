import React from 'react';

interface LogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'full' | 'navbar' | 'mark-only' | 'stacked';
  theme?: 'dark' | 'light';
  showTagline?: boolean;
  hideTaglineOnMobile?: boolean;
  language?: 'bn' | 'en';
}

export const Logo: React.FC<LogoProps> = ({
  className = '',
  size = 'md',
  variant = 'navbar',
  theme = 'dark',
  showTagline = true,
  hideTaglineOnMobile = false,
  language = 'bn'
}) => {
  const iconSizes = {
    sm: 'w-8 h-8',
    md: hideTaglineOnMobile ? 'w-8 h-8 sm:w-10 sm:h-10' : 'w-10 h-10',
    lg: 'w-12 h-12',
    xl: 'w-16 h-16'
  };

  const textSizes = {
    sm: 'text-base',
    md: hideTaglineOnMobile ? 'text-base sm:text-xl' : 'text-xl',
    lg: 'text-2xl',
    xl: 'text-3xl'
  };

  const isLight = theme === 'light';
  const isStacked = variant === 'stacked';
  const textColor = isLight
    ? 'text-white'
    : 'text-[#102A43] dark:text-white';

  return (
    <div
      className={`select-none ${
        isStacked
          ? 'flex flex-col items-center text-center gap-3'
          : 'flex items-center gap-2.5'
      } ${className}`}
    >
      <div className={`${iconSizes[size]} shrink-0`}>
        <svg
          viewBox="0 0 48 48"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-full h-full"
          role="img"
          aria-label="Sanad Prep BD emblem"
        >
          <rect
            x="1"
            y="1"
            width="46"
            height="46"
            rx="12"
            fill="#102A43"
          />
          <rect
            x="2"
            y="2"
            width="44"
            height="44"
            rx="11"
            stroke="#D4AF37"
            strokeWidth="1.2"
          />

          {/* Justice scales */}
          <g
            stroke="#D4AF37"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M24 7V25" />
            <path d="M15 12H33" />
            <path d="M24 7L21.5 9.5H26.5L24 7Z" fill="#D4AF37" />
            <path d="M15 12L10.5 21" />
            <path d="M15 12L19.5 21" />
            <path d="M33 12L28.5 21" />
            <path d="M33 12L37.5 21" />
            <path d="M9 21Q15 27 21 21" />
            <path d="M27 21Q33 27 39 21" />
            <path d="M24 25V28" />
          </g>

          {/* Open book */}
          <g
            stroke="#FFFFFF"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M24 31C20 28.5 15.5 28.5 11 30V39C15.5 37.5 20 37.5 24 40" />
            <path d="M24 31C28 28.5 32.5 28.5 37 30V39C32.5 37.5 28 37.5 24 40" />
            <path d="M24 31V40" />
            <path d="M14 33.5C17 32.7 19.5 33 21 34" />
            <path d="M27 34C29 33 32 32.7 34 33.5" />
          </g>
        </svg>
      </div>

      {variant !== 'mark-only' && (
        <div
          className={`min-w-0 ${
            isStacked ? 'flex flex-col items-center' : 'flex flex-col text-left'
          }`}
        >
          <div
            className={`flex items-center gap-1 leading-none whitespace-nowrap ${
              isStacked ? 'justify-center' : ''
            }`}
          >
            <span className={`font-extrabold tracking-tight ${textSizes[size]} ${textColor}`}>
              SANAD PREP
            </span>
            <span className={`font-extrabold tracking-tight ${textSizes[size]} text-[#D4AF37]`}>
              BD
            </span>
          </div>

          <span className={`mt-1 text-xs sm:text-sm font-bold tracking-wide ${textColor}`}>
            সনদ প্রস্তুতি বিডি
          </span>

          {showTagline && (
            <p
              className={`text-[10px] sm:text-[11px] font-medium tracking-tight mt-1 ${
                hideTaglineOnMobile ? 'hidden sm:block' : ''
              } ${
                isLight ? 'text-slate-300' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {language === 'bn'
                ? 'অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস'
                : 'Skill in Practice, Confidence in Preparation'}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
