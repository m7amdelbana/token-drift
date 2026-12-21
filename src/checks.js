export const CHECKS = {
  "token-value": ["error", "A token in code has a different value from the design token"],
  "platform-value": ["warning", "iOS and Android give the same token different values"],
  "near-color": ["warning", "A colour is close to a token colour but not the same"],
  "unknown-color": ["warning", "A colour matches no token"],
  "hardcoded-color": ["note", "A hardcoded colour repeats a token's value"],
  spacing: ["warning", "A spacing value isn't on the token scale"],
  "corner-radius": ["warning", "A corner radius isn't on the token scale"],
  "font-size": ["warning", "A font size isn't in the token type scale"],
  "font-family": ["warning", "A font isn't one of the token fonts"],
  "missing-token": ["note", "A design token isn't defined in code"],
};

export const SEVERITIES = ["error", "warning", "note", "off"];
