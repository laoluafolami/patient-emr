import React, { useEffect, useState } from 'react';

interface LogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showText?: boolean;
  textColor?: string;
  className?: string;
  /** White-label clinic name. Omit to render the MediCore EMR platform logo. */
  name?: string;
  logoUrl?: string | null;
  tagline?: string;
}

const sizes = {
  sm: 'w-12 h-12',
  md: 'w-16 h-16',
  lg: 'w-24 h-24',
  xl: 'w-32 h-32',
};

const textSizes = {
  sm: 'text-lg',
  md: 'text-2xl',
  lg: 'text-3xl',
  xl: 'text-4xl',
};

export const Logo: React.FC<LogoProps> = ({
  size = 'md',
  showText = true,
  textColor = 'text-neutral-900 dark:text-white',
  className = '',
  name,
  logoUrl,
  tagline,
}) => {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [logoUrl]);

  const clinicName = name?.trim();
  const label = clinicName || 'MediCore EMR';
  const src = (logoUrl && !imageFailed ? logoUrl : '') || '/logo.png';

  return (
    <div className={`flex items-center gap-2.5 min-w-0 ${className}`} title={label}>
      <img
        src={src}
        alt={`${label} logo`}
        onError={() => { if (src !== '/logo.png') setImageFailed(true); }}
        className={`${sizes[size]} object-contain rounded-xl flex-shrink-0`}
      />
      {showText && (
        clinicName ? (
          <span className="min-w-0">
            <span className={`block font-headline font-bold text-sm leading-tight line-clamp-2 ${textColor}`}>
              {clinicName}
            </span>
            {tagline && (
              <span className="mt-0.5 block truncate text-[10px] font-medium text-neutral-400 dark:text-neutral-500">
                {tagline}
              </span>
            )}
          </span>
        ) : (
          <span className={`font-headline font-bold ${textSizes[size]} ${textColor}`}>
            MediCore <span className="text-primary-500">EMR</span>
          </span>
        )
      )}
    </div>
  );
};

export default Logo;
