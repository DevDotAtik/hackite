import type React from 'react';

export type LandingSectionId = 'run-live' | 'featured-tools' | 'categories' | 'why-hackite' | 'preview';

/** Shareable deep link to a landing section. */
export const sectionHref = (id: LandingSectionId) => `/?section=${id}`;

export function jumpToSection(event: React.MouseEvent, id: LandingSectionId) {
  event.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
