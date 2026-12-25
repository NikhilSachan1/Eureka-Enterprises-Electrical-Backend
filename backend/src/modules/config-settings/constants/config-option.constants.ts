import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';

/** The dropdowns a user may add a missing option to, straight from the form they are filling. */
export enum ConfigOptionKind {
  BANK = 'BANK',
  CITY = 'CITY',
}

export const CONFIG_OPTION_KEY_BY_KIND: Record<ConfigOptionKind, string> = {
  [ConfigOptionKind.BANK]: CONFIGURATION_KEYS.BANK_NAMES,
  [ConfigOptionKind.CITY]: CONFIGURATION_KEYS.LOCATION,
};

export const CONFIG_OPTION_PERMISSION = 'configuration.add-option';

export const CONFIG_OPTION_LIMITS = {
  LABEL_MIN: 2,
  LABEL_MAX: 80,
} as const;

export const CONFIG_OPTION_ERRORS = {
  CONFIG_NOT_FOUND: (key: string) => `The '${key}' list is not set up yet`,
  STATE_REQUIRED: 'Choose the state the city belongs to',
  STATE_NOT_FOUND: 'That state is not in the list. Add the state from Configuration first',
  INVALID_LABEL: 'Enter a name with at least one letter or digit',
  BAD_LIST_SHAPE: (key: string) => `The '${key}' list is not in the expected shape`,
} as const;

export const CONFIG_OPTION_RESPONSES = {
  ADDED: (label: string) => `${label} added to the list`,
  ALREADY_THERE: (label: string) => `${label} is already in the list`,
} as const;
