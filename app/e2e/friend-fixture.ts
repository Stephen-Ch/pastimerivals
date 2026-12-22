// Road to 9, 3A: the recorded manager game dressed as a finished 3-inning friend game with drafted teams (test data only).
import type { CView } from '../src/app/challenge-api';
import { friendPicks } from '../src/app/friend';
import { MG_DRAFT, MG_VIEW } from '../src/app/manager-fixture';

export const FG_CODE = 'FriendGame000000000001';
export const FG_PICKS = friendPicks(MG_DRAFT, Array(11).fill(0)), FG_PLAN = [0, 0, 11];
export const FG_VIEW: CView = { ...MG_VIEW, code: FG_CODE, vsCpu: false, you: 'creator', opponentName: 'Pat', creatorTeam: 'Hopkinsville Kingfishers', opponentTeam: 'Hopkinsville Lightkeepers', creatorShort: 'Kingfishers', opponentShort: 'Lightkeepers', drafted: true, yourPicks: FG_PICKS, yourPlan: FG_PLAN };
