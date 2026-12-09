import React from 'react';
import { useApp } from '../context/AppContext';
import { MessageCircle } from 'lucide-react';

interface Props {
  variant?: 'button' | 'compact' | 'card' | 'outline';
  customText?: string;
  className?: string;
  specificContextMessage?: string;
}

export const WhatsAppSupportButton: React.FC<Props> = ({
  variant = 'button',
  customText,
  className = '',
  specificContextMessage
}) => {
  const { supportSettings, language, t } = useApp();

  const cleanNumber = (supportSettings.whatsappNumber || '+8801671819027').replace(/[^0-9]/g, '');
  const message =
    specificContextMessage ||
    supportSettings.whatsappMessage ||
    'Hello Sanad Prep BD Support, I need help with my account or subscription.';
  const waUrl = `https://wa.me/${cleanNumber}?text=${encodeURIComponent(message)}`;

  const buttonLabel = customText || (language === 'bn' ? 'হোয়াটসঅ্যাপ সাপোর্ট (+৮৮০১৬৭১৮১৯০২৭)' : 'WhatsApp Support');

  if (variant === 'compact') {
    return (
      <a
        href={waUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#25D366] hover:bg-[#20ba59] text-white font-bold text-xs transition shadow-xs cursor-pointer active:scale-95 ${className}`}
        title="Chat on WhatsApp"
      >
        <MessageCircle className="w-3.5 h-3.5 fill-current" />
        <span>{buttonLabel}</span>
      </a>
    );
  }

  if (variant === 'outline') {
    return (
      <a
        href={waUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border-2 border-[#25D366] text-[#128C7E] dark:text-[#4ade80] hover:bg-[#25D366]/10 font-bold text-xs sm:text-sm transition cursor-pointer active:scale-95 ${className}`}
        title="Chat on WhatsApp"
      >
        <MessageCircle className="w-4 h-4 text-[#25D366] fill-current" />
        <span>{buttonLabel}</span>
      </a>
    );
  }

  if (variant === 'card') {
    return (
      <div className={`p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${className}`}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#25D366] text-white flex items-center justify-center shrink-0 shadow-sm">
            <MessageCircle className="w-5 h-5 fill-current" />
          </div>
          <div>
            <h4 className="font-bold text-slate-900 dark:text-white text-sm">
              {t('তাৎক্ষণিক সহায়তা প্রয়োজন?', 'Need Instant Assistance?')}
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t(
                `আমাদের অফিসিয়াল হোয়াটসঅ্যাপে যোগাযোগ করুন (${supportSettings.whatsappNumber})`,
                `Chat directly with our support team on WhatsApp (${supportSettings.whatsappNumber})`
              )}
            </p>
          </div>
        </div>

        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#20ba59] text-white font-bold text-xs shrink-0 flex items-center justify-center gap-2 shadow-sm cursor-pointer transition active:scale-95 min-h-[40px]"
        >
          <MessageCircle className="w-4 h-4 fill-current" />
          <span>{t('মেসেজ পাঠান', 'Send Message')}</span>
        </a>
      </div>
    );
  }

  return (
    <a
      href={waUrl}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#20ba59] text-white font-bold text-xs sm:text-sm shadow-md shadow-[#25D366]/20 transition cursor-pointer active:scale-95 ${className}`}
      title="Contact WhatsApp Support"
    >
      <MessageCircle className="w-4 h-4 fill-current" />
      <span>{buttonLabel}</span>
    </a>
  );
};
