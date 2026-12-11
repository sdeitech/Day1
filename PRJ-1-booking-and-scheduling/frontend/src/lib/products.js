// How each made-up product looks. The server owns the catalogue and prices; this is only the picture.
export const LOOK = {
  rose_dozen: { emoji: '🌹', tint: '#fde4e8' },
  tulip_mix: { emoji: '🌷', tint: '#fde9f2' },
  sunflower_bunch: { emoji: '🌻', tint: '#fff1c2' },
  lily_white: { emoji: '💮', tint: '#eef2f7' },
  orchid_pot: { emoji: '🪴', tint: '#ece6fa' },
  grand_bouquet: { emoji: '💐', tint: '#e5f5e9' },
};
export const lookOf = (id) => LOOK[id] ?? { emoji: '🌸', tint: '#fde8ef' };

export const OCCASION_LABEL = {
  birthday: 'Birthday',
  anniversary: 'Anniversary',
  thank_you: 'Thank you',
  get_well: 'Get well',
  sympathy: 'Sympathy',
  housewarming: 'Housewarming',
};
