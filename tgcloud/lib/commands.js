// lib/commands.js
// Role-based Telegram Bot command menus using setMyCommands / deleteMyCommands scopes.

export const PUBLIC_COMMANDS = [
  { command: 'start', description: 'Main menu and campus events overview' },
  { command: 'today', description: 'View events happening today at AASTU' },
  { command: 'week', description: 'View the 7-day upcoming campus schedule' },
  { command: 'online', description: 'View upcoming online events' },
  { command: 'deadlines', description: 'View open deadlines & registrations' },
  { command: 'opportunities', description: 'Browse open opportunities & sign-ups' },
  { command: 'announcements', description: 'View latest campus announcements' },
  { command: 'events', description: 'Browse events filtered by category' },
  { command: 'search', description: 'Search events and opportunities by keyword' },
  { command: 'digest', description: 'Subscribe to daily & weekly event notifications' },
  { command: 'cancel', description: 'Cancel active action and return to main menu' },
  { command: 'help', description: 'Show bot commands and guide' },
];

export const SUBMIT_COMMAND = {
  command: 'submit',
  description: 'Submit an event, opportunity, or announcement',
};

export const MY_SUBMISSIONS_COMMAND = {
  command: 'mysubmissions',
  description: 'View status of your submitted posts',
};

export const ADMIN_ONLY_COMMANDS = [
  { command: 'pending', description: 'View pending submissions awaiting approval' },
  { command: 'whoami', description: 'Display your Telegram User ID & role' },
  { command: 'chatid', description: 'Display the current Chat ID' },
];

export const OWNER_ONLY_COMMANDS = [
  { command: 'owner', description: 'Open the Owner Control Panel' },
  { command: 'add_club', description: 'Register a new organizer (club or office)' },
  { command: 'add_club_admin', description: 'Add a verified organizer representative' },
  { command: 'remove_club_admin', description: 'Remove an organizer representative' },
  { command: 'officers', description: 'View all verified organizer representatives' },
  { command: 'add_admin', description: 'Add an Admin Group moderator' },
  { command: 'remove_admin', description: 'Remove an Admin Group moderator' },
  { command: 'admins', description: 'View all active moderators' },
  { command: 'seed', description: 'Populate sample data for testing' },
  { command: 'setup', description: 'Sync bot command menus' },
];

/**
 * Returns the exact command list a user should see when typing '/' based on their role.
 */
export function getCommandsForRole({ isOwner = false, isAdmin = false, isOfficer = false } = {}) {
  const base = [...PUBLIC_COMMANDS];
  if (isOwner) {
    return [...base, SUBMIT_COMMAND, MY_SUBMISSIONS_COMMAND, ...ADMIN_ONLY_COMMANDS, ...OWNER_ONLY_COMMANDS];
  }
  if (isAdmin) {
    return [...base, SUBMIT_COMMAND, MY_SUBMISSIONS_COMMAND, ...ADMIN_ONLY_COMMANDS];
  }
  if (isOfficer) {
    return [...base, SUBMIT_COMMAND, MY_SUBMISSIONS_COMMAND];
  }
  return base;
}

/**
 * Sets the default public command menu (no /submit) and optional Admin Group menu.
 */
export async function syncDefaultCommands(api, adminGroupId = null) {
  await api.setMyCommands({
    commands: PUBLIC_COMMANDS,
    scope: { type: 'default' },
  });

  if (adminGroupId) {
    try {
      await api.setMyCommands({
        commands: [...ADMIN_ONLY_COMMANDS, { command: 'help', description: 'Show bot commands and guide' }],
        scope: { type: 'chat', chat_id: Number(adminGroupId) },
      });
    } catch (err) {
      console.warn('[commands] Could not set Admin Group commands:', err?.description || err?.message);
    }
  }
}

/**
 * Syncs the '/' command menu for a specific user's private chat.
 * Falls back gracefully if the user hasn't started a DM with the bot yet.
 */
export async function syncUserCommands({
  api,
  userId,
  isOwner = false,
  isAdmin = false,
  isOfficer = false,
}) {
  if (!userId) return;
  const scope = { type: 'chat', chat_id: Number(userId) };
  try {
    if (isOwner || isAdmin || isOfficer) {
      await api.setMyCommands({
        commands: getCommandsForRole({ isOwner, isAdmin, isOfficer }),
        scope,
      });
    } else {
      await api.deleteMyCommands({ scope });
    }
  } catch (err) {
    // Expected if user has never started a private chat with the bot
    console.warn(`[commands] Could not sync commands for user ${userId}:`, err?.description || err?.message);
  }
}
