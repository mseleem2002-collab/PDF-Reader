import { createContext } from 'react';
import type { ImageSearchSettings } from '../types';

// Shared by regular and streaming Markdown, diagrams, PDF crops and search previews.
export const ImageViewerLayout = createContext<ImageSearchSettings['viewerLayout']>('fullscreen');
