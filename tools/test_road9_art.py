"""Road to 9, 1C: the manifest behind 'everyone in colour'. Run from the repo root."""
import csv, json, os

MAN = json.load(open('app/public/art-manifest.json'))


def _ngl():
    return [r['id'] for r in csv.DictReader(open('data/tone/tones-ngl.csv', encoding='utf-8-sig'))]


def _urls(x):
    if isinstance(x, str): return [x] if x.startswith('/art/') else []
    return [u for v in (x.values() if isinstance(x, dict) else x if isinstance(x, list) else []) for u in _urls(v)]


def test_every_art_file_in_the_manifest_exists():
    urls = _urls(MAN); assert len(urls) > 100
    assert [u for u in urls if not os.path.exists('app/public' + u)] == []


def test_every_negro_leagues_player_has_his_own_tone():
    ids = _ngl(); assert len(ids) == len(set(ids)) == 1336
    assert [i for i in ids if i not in MAN['tones']] == []


def test_the_one_white_player_of_the_leagues_is_not_toned_by_membership():
    assert 'klepe102' not in _ngl() and MAN['tones']['klepe102'] == 'light'


def test_held_players_have_no_tone():
    assert len(MAN['hold']) == 18 and not set(MAN['hold']) & set(MAN['tones'])
