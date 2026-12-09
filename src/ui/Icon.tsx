import { createElement, type SVGProps } from 'react';
import { lucideIconNodes } from './lucideIconNodes';

export type IconName = keyof typeof lucideIconNodes;

export function Icon({ name, size = 17, className, ...props }: SVGProps<SVGSVGElement> & { name: IconName; size?: number }) {
  const classes = ['vd-icon', name === 'loading' && 'vd-icon-spinning', className].filter(Boolean).join(' ');
  return <svg {...props} className={classes} width={size} height={size} viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet"
    fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false">
    {lucideIconNodes[name].map(([tag, attributes], index) => createElement(tag, { ...attributes, key: index }))}
  </svg>;
}
