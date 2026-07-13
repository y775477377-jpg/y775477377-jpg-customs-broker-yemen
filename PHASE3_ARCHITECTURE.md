# Phase 3 Architecture

Phase 3 adds office-code authentication, refresh-session rotation, date-aware subscription write guards, forced RLS on tenant operational tables, and a data-driven customs calculation module.

Declaration lifecycle is `draft -> calculated -> approved`. Editing calculation-sensitive declaration data or items invalidates the active snapshot and returns the declaration to `draft`. Approval locks the declaration and verifies the current data hash against the latest active calculation snapshot.
