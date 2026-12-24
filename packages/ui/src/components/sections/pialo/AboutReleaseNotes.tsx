import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { SETTINGS_SECTION_TITLE_CLASS, SettingsSection } from '@/components/sections/shared/SettingsSection';
import { fetchReleaseNotes, formatReleaseDate, type ReleaseNotesRelease } from '@/components/update/releaseNotes';
import { ReleaseIllustration } from '@/components/update/ReleaseIllustration';
import { ReleaseNotesBody } from '@/components/update/ReleaseNotesBody';
import { getCurrentIntlLocale, useI18n } from '@/lib/i18n';
import { formatCanaryBuild, parseCanaryVersion } from '@/lib/updateChannel';

const GITHUB_RELEASES_URL = 'https://github.com/seam95/pialo/releases';

const TITLE_KEYS = {
  installed: {
    current: 'settings.pialo.about.releaseNotes.current',
    since: 'settings.pialo.about.releaseNotes.since',
  },
  app: {
    current: 'settings.pialo.about.releaseNotes.app.current',
    since: 'settings.pialo.about.releaseNotes.app.since',
  },
  server: {
    current: 'settings.pialo.about.releaseNotes.server.current',
    since: 'settings.pialo.about.releaseNotes.server.since',
  },
} as const;

type ReleaseCardProps = {
  release: ReleaseNotesRelease;
  label: { version: string; date: string | null } | null;
};

const ReleaseCard: React.FC<ReleaseCardProps> = ({ release, label }) => {
  const art = release.presentation;
  return (
    <div className="tr-tile relative overflow-hidden rounded-lg p-4">
      {art && (
        <ReleaseIllustration
          presentation={art}
          className="pointer-events-none absolute end-2 top-1 w-[140px] opacity-90 sm:w-[190px]"
        />
      )}
      <div className={art ? 'relative pe-28 sm:pe-40' : 'relative'}>
        {label && (
          <div className="mb-3 flex items-center gap-3">
            <span className="typography-ui-label rounded bg-[var(--primary-base)]/10 px-1.5 py-0.5 font-mono text-[var(--primary-base)]">
              {label.version}
            </span>
            {label.date && <span className="typography-meta text-muted-foreground">{label.date}</span>}
          </div>
        )}
        <ReleaseNotesBody notes={release} folded={label !== null} />
      </div>
    </div>
  );
};

type AboutReleaseNotesProps = {
  version: string;
  since: string | null;
  describeVersion: (version: string, beside?: string | null) => string;
  owner: keyof typeof TITLE_KEYS;
};

export const AboutReleaseNotes: React.FC<AboutReleaseNotesProps> = ({ version, since, describeVersion, owner }) => {
  const { t } = useI18n();
  const [loaded, setLoaded] = React.useState<{ key: string; releases: ReleaseNotesRelease[] } | null>(null);
  const requestKey = `${since ?? ''}>${version}`;

  React.useEffect(() => {
    const controller = new AbortController();
    void fetchReleaseNotes(version, since, controller.signal).then((releases) => {
      if (!controller.signal.aborted) setLoaded(releases ? { key: requestKey, releases } : null);
    });
    return () => controller.abort();
  }, [version, since, requestKey]);

  const releases = loaded?.key === requestKey ? loaded.releases : [];
  if (releases.length === 0) return null;

  const single = releases.length === 1 ? releases[0] : null;
  const showDate = single && !since && !parseCanaryVersion(single.version);
  const canaries = releases.map((release) => parseCanaryVersion(release.version));
  const labelOf = (release: ReleaseNotesRelease, index: number): ReleaseCardProps['label'] => {
    const canary = canaries[index];
    if (!canary) return { version: `v${release.version}`, date: formatReleaseDate(release.date) };
    const sameDay = canaries.find((other, otherIndex) => otherIndex !== index && other?.builtOn.getTime() === canary.builtOn.getTime());
    return { version: t('updateDialog.canary.night', { date: formatCanaryBuild(canary, getCurrentIntlLocale(), sameDay) }), date: null };
  };
  return (
    <SettingsSection
      title={(
        <h2 className={SETTINGS_SECTION_TITLE_CLASS}>
          {since
            ? t(TITLE_KEYS[owner].since, { version: describeVersion(since, version) })
            : t(TITLE_KEYS[owner].current, { version: describeVersion(version) })}
          {showDate && <span className="typography-meta whitespace-nowrap text-muted-foreground"> · {formatReleaseDate(single.date)}</span>}
        </h2>
      )}
      headerAction={GITHUB_RELEASES_URL ? (
        <a
          href={GITHUB_RELEASES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 typography-meta text-muted-foreground transition-colors hover:text-foreground"
        >
          {t('settings.pialo.about.releaseNotes.allReleases')}
          <Icon name="external-link" className="size-3.5" />
        </a>
      ) : null}
      contentClassName="space-y-2"
    >
      {releases.map((release, index) => (
        <ReleaseCard key={release.version} release={release} label={since ? labelOf(release, index) : null} />
      ))}
    </SettingsSection>
  );
};
