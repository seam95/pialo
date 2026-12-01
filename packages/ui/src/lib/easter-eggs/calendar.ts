
export type Occasion = 'halloween' | 'newYearsEve' | 'newYearsDay';

export const occasionOf = (date: Date): Occasion | null => {
  const month = date.getMonth();
  const day = date.getDate();
  if (month === 9 && day === 31) return 'halloween';
  if (month === 11 && day === 31) return 'newYearsEve';
  if (month === 0 && day === 1) return 'newYearsDay';
  return null;
};

export const isFridayEvening = (date: Date): boolean => date.getDay() === 5 && date.getHours() >= 18;

export const isSmallHours = (date: Date): boolean => date.getHours() < 5;

export const isDeepNight = (date: Date): boolean => date.getHours() >= 1 && date.getHours() < 5;
