import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useI18n, type I18nKey, type Locale } from '@/lib/i18n';
import { tourSteps, type TourStep } from './tour';
import { TourPreview } from './TourPreview';
import './tour.css';

const STEP_TITLE_KEYS = {
  welcome: 'tour.welcome.title',
  providers: 'tour.providers.title',
  changes: 'tour.changes.title',
  workStatus: 'tour.workStatus.title',
  lead: 'tour.lead.title',
  remote: 'tour.remote.title',
} as const satisfies Record<TourStep, I18nKey>;

const LanguagePicker: React.FC<{ onLocale: (locale: Locale) => Promise<void> | void }> = ({ onLocale }) => {
  const { t, locale, label, locales } = useI18n();
  return (
    <Select
      value={locale}
      onValueChange={(value) => {
        const next = locales.find((entry) => entry === value);
        if (next) void onLocale(next);
      }}
    >
      <SelectTrigger aria-label={t('settings.appearance.language.label')}>
        <Icon name="global" className="size-4" />
        <SelectValue>{label(locale)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {locales.map((item) => {
          const displayName = new Intl.DisplayNames([item], { type: 'language' }).of(item);
          return (
            <SelectItem key={item} value={item}>
              <bdi lang={item}>{displayName ?? label(item)}</bdi>
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
};

export type TourDialogProps = {
  hidden: boolean;
  enterpriseMode: boolean;
  remoteAccessRestricted: boolean;
  onClose: () => void;
  onLocale: (locale: Locale) => Promise<void> | void;
  onOpenProviders: () => void;
  onAddProject: () => void;
};

export const TourDialog: React.FC<TourDialogProps> = ({
  hidden,
  enterpriseMode,
  remoteAccessRestricted,
  onClose,
  onLocale,
  onOpenProviders,
  onAddProject,
}) => {
  const { t, direction } = useI18n();
  const steps = tourSteps({ enterpriseMode, remoteAccessRestricted });
  const [selectedStep, setSelectedStep] = React.useState<TourStep>('welcome');
  const currentIndex = Math.max(0, steps.indexOf(selectedStep));
  const step = steps[currentIndex] ?? 'welcome';
  const isLastStep = currentIndex === steps.length - 1;
  const popupRef = React.useRef<HTMLDivElement>(null);

  const handleNext = () => {
    if (!isLastStep) {
      const nextStep = steps[currentIndex + 1];
      if (nextStep) setSelectedStep(nextStep);
      return;
    }
    onClose();
    onAddProject();
  };

  if (hidden) return null;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        ref={popupRef}
        initialFocus={popupRef}
        showCloseButton={false}
        className="pialo-tour h-[min(560px,88dvh)] max-[722px]:h-[min(760px,94dvh)] max-w-[900px] gap-0 overflow-hidden p-0"
        onKeyDown={(event) => {
          if (
            event.defaultPrevented
            || event.altKey
            || event.ctrlKey
            || event.metaKey
            || event.shiftKey
            || event.nativeEvent.isComposing
            || (event.target instanceof Element && event.target.closest('[role="combobox"][aria-expanded="true"],[role="listbox"]'))
          ) {
            return;
          }
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            const forward = (event.key === 'ArrowRight') === (direction === 'ltr');
            const target = steps[currentIndex + (forward ? 1 : -1)];
            if (target) setSelectedStep(target);
          } else if (event.key === 'Enter' && event.target === event.currentTarget) {
            event.preventDefault();
            handleNext();
          }
        }}
      >
        <div className="flex justify-end px-4 pt-3">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {t('tour.skip')}
          </Button>
        </div>
        <div key={step} className="pialo-tour-body min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col items-start gap-4 text-muted-foreground">
            <DialogTitle className="pialo-tour-title text-foreground" aria-live="polite">
              {t(STEP_TITLE_KEYS[step])}
            </DialogTitle>
            {step === 'welcome' && (
              <>
                <p className="typography-markdown leading-relaxed">{t('tour.welcome.body')}</p>
                <LanguagePicker onLocale={onLocale} />
              </>
            )}
            {step === 'providers' && (
              <>
                <p className="typography-markdown leading-relaxed">{t('tour.providers.body')}</p>
                <Button type="button" variant="outline" size="sm" onClick={onOpenProviders}>
                  <Icon name="add" className="size-4" />
                  {t('tour.providers.action')}
                </Button>
              </>
            )}
            {step === 'changes' && (
              <p className="typography-markdown leading-relaxed">{t('tour.changes.body')}</p>
            )}
            {step === 'workStatus' && (
              <p className="typography-markdown leading-relaxed">{t('tour.workStatus.body')}</p>
            )}
            {step === 'lead' && (
              <p className="typography-markdown leading-relaxed">{t('tour.lead.body')}</p>
            )}
            {step === 'remote' && (
              <p className="typography-markdown leading-relaxed">
                {t(enterpriseMode ? 'tour.remote.bodyEnterprise' : 'tour.remote.body')}
              </p>
            )}
          </div>
          <TourPreview step={step} enterpriseMode={enterpriseMode} />
        </div>
        <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 px-5 py-4">
          <div>
            {currentIndex > 0 && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t('onboarding.common.actions.back')}
                onClick={() => {
                  const prevStep = steps[currentIndex - 1];
                  if (prevStep) setSelectedStep(prevStep);
                }}
              >
                <Icon name="arrow-left" className="size-4" />
              </Button>
            )}
          </div>
          <div className="flex items-center">
            {steps.map((item) => (
              <button
                type="button"
                key={item}
                aria-label={t(STEP_TITLE_KEYS[item])}
                aria-current={item === step ? 'step' : undefined}
                className="group flex h-9 items-center px-1"
                onClick={() => setSelectedStep(item)}
              >
                <span
                  className={`pialo-tour-dot h-[3px] rounded-full group-hover:bg-foreground group-focus-visible:bg-foreground ${item === step ? 'w-7 bg-foreground' : 'w-2 bg-foreground/20 sm:w-3'}`}
                />
              </button>
            ))}
          </div>
          <Button type="button" className="justify-self-end" onClick={handleNext}>
            {t(isLastStep ? 'sessions.sidebar.header.actions.addProject' : 'tour.next')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
