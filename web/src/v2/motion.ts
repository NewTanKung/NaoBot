export const GLASS_SPRING = {
  type: "spring" as const,
  stiffness: 420,
  damping: 34,
  mass: 0.8,
};

export const MORPH_SPRING = {
  type: "spring" as const,
  stiffness: 360,
  damping: 30,
  mass: 0.9,
};

export const TAP_SPRING = {
  type: "spring" as const,
  stiffness: 520,
  damping: 32,
  mass: 0.65,
};

export const PAGE_TRANSITION = {
  duration: 0.2,
  ease: [0.22, 1, 0.36, 1] as const,
};
