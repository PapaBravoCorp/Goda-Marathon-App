import React from 'react';
import { ExternalLink } from 'lucide-react';
import { isMapLink, isWebLink } from '../utils/eventFeatures';

/** "Open map" for an event feature that has a link. Renders nothing otherwise. */
export function FeatureLink({ feature }) {
  if (!isWebLink(feature.link)) return null;
  return (
    <a className="feature-link" href={feature.link.trim()} target="_blank" rel="noopener noreferrer">
      {isMapLink(feature.link) ? 'Open map' : 'Open link'}
      <ExternalLink size={15} aria-hidden="true" />
      <span className="sr-only"> for {feature.title} (opens in a new tab)</span>
    </a>
  );
}
