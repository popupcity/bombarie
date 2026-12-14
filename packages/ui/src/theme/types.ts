export type Variant = 'solid' | 'outline' | 'soft' | 'ghost' | 'quiet';
export type Tone = string;
export type Size = 'sm' | 'md' | 'lg';

export type Color = string | { light: string; dark: string };

export interface ToneColors {
  fill: Color;
  on: Color;
  text: Color;
  soft?: Color;
  line?: string;
  lineStrong?: string;
}

export interface TypeStyle {
  font: string;
  weight: number;
  tracking?: string;
  transform?: string;
}

export interface Theme {
  name: string;
  fontSources: readonly string[];
  accepted?: Record<string, string>;
  features?: string;
  palette?: Record<string, string>;
  accent?: string;
  dim?: number;
  toneVars?: { hover: string; line: string; lineStrong: string };
  arrow?: 'chevron' | 'plain';
  type: { body: TypeStyle; heading: TypeStyle; card?: TypeStyle; label?: { weight: number; tracking: string }; quiet?: TypeStyle; control: TypeStyle };
  colors: { page: Color; surface: Color; ink: Color; inkSoft: Color; line: Color };
  tones: Record<string, ToneColors>;
  hover?: ToneColors;
  variants: readonly Variant[];
  sizes: Partial<Record<Size, string>>;
  radiusControl: string;
  radiusField: string;
  controlRing: string;
}
