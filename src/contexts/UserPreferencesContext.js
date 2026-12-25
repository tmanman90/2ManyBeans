import { createContext } from 'react';

// On its own so small recipe parts can read a preference without loading
// Firebase through useUserProfile.
export const UserPreferencesContext = createContext(null);
