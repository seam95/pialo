import React from 'react';
import { RowMarkTooltip } from './RowMarkTooltip';
import { Icon } from '@/components/icon/Icon';
import { cn, formatDirectoryName } from '@/lib/utils';
import { PROJECT_ICON_MAP, resolveProjectColor, ProjectIconImage } from '@/lib/projectMeta';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import { useZoneProjectNames } from './useZoneProjectNames';

type TimelineRowProject = {
  id: string;
  label?: string | null;
  path?: string | null;
  icon?: string | null;
  color?: string | null;
  iconImage?: { mime: string; updatedAt: number; source: 'custom' | 'auto' } | null;
  iconBackground?: string | null;
};

type Props = {
  compact?: boolean;
  project: TimelineRowProject | null;
  projectLabel: string | null;
  title: React.ReactNode;
  titleLead?: React.ReactNode;
  titleClassName: string;
  branchLabel: string | null;
  metaLineLead?: React.ReactNode;
  leadToggle?: React.ReactNode;
  leadIconClassName?: string;
  leadMaskClassName?: string;
  leadIcon?: React.ReactNode;
  statusDot: React.ReactNode;
  pinnedMarker: React.ReactNode;
  timeSlot: React.ReactNode;
  directoryIndicator: React.ReactNode;
  zombieIndicator: React.ReactNode;
  doneHint?: React.ReactNode;
  hideMetaOnHoverClass: string;
  actionsReserveClass?: string;
  actionsMaskClass?: string;
  renderTitle?: (content: React.ReactNode) => React.ReactNode;
  actions?: React.ReactNode;
};

const ProjectImageIcon: React.FC<{ project: TimelineRowProject; fallback: React.ReactNode }> = ({ project, fallback }) => {
  const { currentTheme } = useThemeSystem();
  return <ProjectIconImage
    project={{ id: project.id, iconImage: project.iconImage ?? null }}
    options={{ themeVariant: currentTheme.metadata.variant, iconColor: currentTheme.colors.surface.foreground }}
    className="h-full w-full object-contain"
    fallback={fallback}
  />;
};

export const TimelineProjectIcon: React.FC<{ project: TimelineRowProject; label: string | null }> = ({ project, label }) => {
  const iconName = project.icon ? PROJECT_ICON_MAP[project.icon] : null;
  const iconColor = resolveProjectColor(project.color);
  const glyph = iconName
    ? <Icon name={iconName} className={cn('h-3 w-3', !iconColor && 'text-muted-foreground')} style={iconColor ? { color: iconColor } : undefined} />
    : <Icon name="folder" className="h-3 w-3 text-muted-foreground" style={iconColor ? { color: iconColor } : undefined} />;
  const labelProps = label ? { role: 'img', 'aria-label': label } : {};
  const mark = project.iconImage
    ? <span
      className="inline-flex h-3 w-3 flex-shrink-0 items-center justify-center overflow-hidden rounded-sm"
      style={project.iconBackground ? { backgroundColor: project.iconBackground } : undefined}
      {...labelProps}
    >
      <ProjectImageIcon project={project} fallback={glyph} />
    </span>
    : <span className="inline-flex h-3 w-3 flex-shrink-0 items-center justify-center" {...labelProps}>{glyph}</span>;
  return label ? <RowMarkTooltip label={label}>{mark}</RowMarkTooltip> : mark;
};

const WHOLE_PROJECT_NAME_LENGTH = 8;

export const TimelineProjectName: React.FC<{ project: TimelineRowProject; fallback?: string | null; separated: boolean }> = ({ project, fallback = null, separated }) => {
  const name = project.label?.trim() || (project.path ? formatDirectoryName(project.path, null) : null) || fallback;
  if (!name) return null;
  return <>
    <span
      dir="auto"
      className={cn('truncate typography-micro text-muted-foreground', name.length > WHOLE_PROJECT_NAME_LENGTH ? 'min-w-16 shrink-[999]' : 'shrink-0')}
    >
      {name}
    </span>
    {separated ? <span aria-hidden="true" className="flex-shrink-0 typography-micro text-muted-foreground">·</span> : null}
  </>;
};

export const SessionTimelineRowBody: React.FC<Props> = ({
  compact = false,
  project,
  projectLabel,
  title,
  titleLead = null,
  titleClassName,
  branchLabel,
  metaLineLead = null,
  leadToggle = null,
  leadIconClassName,
  leadMaskClassName,
  leadIcon: leadIconOverride = null,
  statusDot,
  pinnedMarker,
  timeSlot,
  directoryIndicator,
  zombieIndicator,
  doneHint = null,
  hideMetaOnHoverClass,
  actionsReserveClass,
  actionsMaskClass,
  renderTitle,
  actions = null,
}) => {
  const meta = <span className={cn('ms-auto flex flex-shrink-0 items-center gap-1', hideMetaOnHoverClass)}>
    {doneHint}
    {compact ? zombieIndicator : null}
    {directoryIndicator}
    {pinnedMarker}
    {statusDot}
    {timeSlot ? <span className="typography-micro leading-none text-muted-foreground tabular-nums">{timeSlot}</span> : null}
  </span>;
  const projectNamed = useZoneProjectNames() && Boolean(project);
  const leadIcon = project
    ? <TimelineProjectIcon project={project} label={projectNamed ? null : projectLabel} />
    : leadIconOverride ?? null;
  const maskedLead = Boolean(leadToggle && !leadIcon && leadMaskClassName);
  const branchText = (
    <span className={cn('min-w-0 truncate typography-micro text-muted-foreground', maskedLead && leadMaskClassName)}>{branchLabel}</span>
  );
  const branchLine = metaLineLead ?? (branchLabel ? <>{branchText}</> : null);
  const leadSlot = leadToggle && (leadIcon || !maskedLead) ? (
    <span className="relative inline-flex size-3 flex-shrink-0 items-center justify-center">
      {leadIcon ? <span className={cn('inline-flex', leadIconClassName)}>{leadIcon}</span> : null}
      {leadToggle}
    </span>
  ) : maskedLead ? (
    <span className="absolute inset-y-0 start-0 z-10 inline-flex w-3 items-center justify-center">{leadToggle}</span>
  ) : leadIcon;
  const titleLine = (
    <div dir="auto" className={cn('tr-ui-start-align min-w-0 flex-1 truncate typography-ui-label font-normal', actionsMaskClass, titleClassName)}>{title}</div>
  );
  const titleWithLead = <>{titleLead}{titleLine}</>;
  const titleBox = (
    <div className={cn('@container relative flex min-w-0 flex-1 items-center gap-2', actionsReserveClass)}>
      {renderTitle ? renderTitle(titleWithLead) : titleWithLead}
      {actions}
    </div>
  );
  if (compact) {
    return <div className="relative flex min-w-0 flex-1 items-center gap-2">
      {titleBox}
      {meta}
    </div>;
  }
  const secondLine = Boolean(leadToggle || leadIcon || branchLine || zombieIndicator);
  return <div className="flex min-w-0 flex-1 flex-col gap-px">
    <div className="flex h-5 w-full min-w-0 items-center gap-2">
      {titleBox}
      {meta}
    </div>
    {secondLine ? <div className="relative flex h-4 w-full min-w-0 items-center gap-1">
      {leadSlot}
      {project && projectNamed ? <TimelineProjectName project={project} fallback={projectLabel} separated={Boolean(branchLine) && !metaLineLead} /> : null}
      {project ? branchLine : metaLineLead ?? (branchLabel ? branchText : null)}
      <span className="ms-auto flex flex-shrink-0 items-center gap-1">
        {zombieIndicator}
      </span>
    </div> : null}
  </div>;
};
