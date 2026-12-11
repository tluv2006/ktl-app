// KTL Deck Lab: Forge's AI-vs-AI simulation, plus a snapshot of every player's zones (hand included) at the
// start of each turn and every card drawn. Output matches Forge's own "sim" mode, with extra lines that
// start with "KTLSNAP " / "KTLDRAW " holding JSON. Built against the Forge jar at container start.
import com.google.common.eventbus.Subscribe;
import com.google.gson.Gson;
import forge.deck.Deck;
import forge.deck.io.DeckSerializer;
import forge.game.*;
import forge.ai.LobbyPlayerAi;
import forge.game.card.Card;
import forge.game.combat.Combat;
import forge.game.combat.CombatUtil;
import forge.game.event.GameEventAttackersDeclared;
import forge.game.keyword.Keyword;
import forge.game.keyword.KeywordInterface;
import forge.game.staticability.StaticAbility;
import forge.game.event.GameEventCardChangeZone;
import forge.game.event.GameEventTurnBegan;
import forge.game.player.Player;
import forge.game.player.RegisteredPlayer;
import forge.game.zone.ZoneType;
import forge.gui.GuiBase;
import forge.model.FModel;
import forge.player.GamePlayerUtil;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;

public class KtlSim {
    static final Gson GSON = new Gson();

    public static void main(String[] args) throws Exception {
        if (System.getProperty("java.awt.headless") == null) System.setProperty("java.awt.headless", "true");
        GuiBase.setInterface(new forge.GuiDesktop());
        FModel.initialize(null, null);
        System.out.println("Simulation mode");

        List<String> decks = new ArrayList<>();
        List<String> profiles = new ArrayList<>();
        String dir = "."; int games = 1; int timeout = 600;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "sim": case "-f": if (args[i].equals("-f")) i++; break;
                case "-D": dir = args[++i]; break;
                case "-n": games = Integer.parseInt(args[++i]); break;
                case "-c": timeout = Integer.parseInt(args[++i]); break;
                // KTL: AI play style per deck, comma separated (Default, Cautious, Reckless, Experimental, Hard, Hardest, or blank)
                case "-p": profiles.addAll(Arrays.asList(args[++i].split(",", -1))); break;
                case "-d": while (i + 1 < args.length && !args[i + 1].startsWith("-")) decks.add(args[++i]); break;
                default: break;
            }
        }
        GameRules rules = new GameRules(GameType.Commander);
        rules.setAppliedVariants(EnumSet.of(GameType.Commander));
        rules.setSimTimeout(timeout);
        List<RegisteredPlayer> players = new ArrayList<>();
        StringBuilder title = new StringBuilder();
        for (int k = 0; k < decks.size(); k++) {
            File f = new File(dir, decks.get(k));
            Deck d = f.exists() ? DeckSerializer.fromFile(f) : null;
            if (d == null) { System.out.println("Could not load deck - " + decks.get(k) + ", match cannot start"); return; }
            String name = "Ai(" + (k + 1) + ")-" + d.getName();
            if (k > 0) title.append(" vs ");
            title.append(name);
            RegisteredPlayer rp = RegisteredPlayer.forCommander(d);
            forge.LobbyPlayer lp = GamePlayerUtil.createAiPlayer(name, k);
            String prof = k < profiles.size() ? profiles.get(k).trim() : "";
            if (lp instanceof LobbyPlayerAi ai) {
                if (!prof.isEmpty()) { ai.setAiProfile(prof); ai.setRotateProfileEachGame(false); }
                System.out.println("KTLPROFILE " + GSON.toJson(Map.of("player", name, "profile", ai.getAiProfile() == null ? "" : ai.getAiProfile())));
            }
            rp.setPlayer(lp);
            players.add(rp);
        }
        System.out.println(title + " - " + games + " game" + (games == 1 ? "" : "s") + " of Commander");
        Match match = new Match(rules, players, "KTL");
        for (int g = 0; g < games; g++) playOne(match, g, timeout);
        System.out.flush();
        System.exit(0);
    }

    static void playOne(Match match, int index, int timeout) {
        long start = System.currentTimeMillis();
        Game game = match.createGame();
        game.setNoGUIUser();
        Tap tap = new Tap(game, index + 1);
        game.subscribeToEvents(tap);
        ExecutorService ex = Executors.newSingleThreadExecutor();
        Future<?> run = ex.submit(() -> match.startGame(game));
        try { run.get(timeout, TimeUnit.SECONDS); }
        catch (TimeoutException e) { run.cancel(true); System.out.println("Stopping slow match as draw"); }
        catch (Exception | StackOverflowError e) { e.printStackTrace(); }
        finally { ex.shutdownNow(); game.setGameOver(GameEndReason.Draw); }
        long ms = System.currentTimeMillis() - start;
        tap.snapshot("end", game.getPhaseHandler().getTurn());

        List<GameLogEntry> log = game.getGameLog().getLogEntries(null);
        Collections.reverse(log);
        for (GameLogEntry l : log) System.out.println(l);
        if (game.getOutcome() == null || game.getOutcome().isDraw()) System.out.printf("%nGame Result: Game %d ended in a Draw! Took %d ms.%n", index + 1, ms);
        else System.out.printf("%nGame Result: Game %d ended in %d ms. %s has won!%n%n", index + 1, ms, game.getOutcome().getWinningLobbyPlayer().getName());
        System.out.flush();
    }

    public static class Tap {
        final Game game; final int index;
        Tap(Game game, int index) { this.game = game; this.index = index; }

        @Subscribe
        public void onEvent(Object e) {
            try {
                if (e instanceof GameEventTurnBegan t) snapshot("start", t.turnNumber());
                else if (e instanceof GameEventAttackersDeclared) attacks();
                else if (e instanceof GameEventCardChangeZone z && z.from() != null && z.to() != null
                        && z.from().zoneType() == ZoneType.Library && z.to().zoneType() == ZoneType.Hand && z.card() != null) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("game", index); m.put("turn", game.getPhaseHandler().getTurn());
                    m.put("player", z.to().player() != null ? z.to().player().getName() : "");
                    m.put("card", z.card().getCurrentState().getName());
                    System.out.println("KTLDRAW " + GSON.toJson(m));
                }
            } catch (Throwable ignored) { /* never break the game over a snapshot */ }
        }

        void snapshot(String when, int turn) {
            List<Object> ps = new ArrayList<>();
            for (Player p : game.getRegisteredPlayers()) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("name", p.getName());
                m.put("life", p.getLife());
                m.put("poison", p.getPoisonCounters());
                m.put("lost", p.hasLost());
                m.put("library", p.getCardsIn(ZoneType.Library).size());
                m.put("hand", names(p.getCardsIn(ZoneType.Hand)));
                m.put("graveyard", names(p.getCardsIn(ZoneType.Graveyard)));
                m.put("exile", names(p.getCardsIn(ZoneType.Exile)));
                m.put("command", names(p.getCardsIn(ZoneType.Command)));
                List<Object> cmd = new ArrayList<>();
                for (Map.Entry<Card, Integer> d : p.getCommanderDamage()) if (d.getValue() != null && d.getValue() > 0) cmd.add(Map.of("from", d.getKey().getName(), "owner", d.getKey().getOwner().getName(), "n", d.getValue()));
                m.put("cmdDamage", cmd);
                List<Object> bf = new ArrayList<>();
                for (Card c : p.getCardsIn(ZoneType.Battlefield)) {
                    Map<String, Object> b = new LinkedHashMap<>();
                    b.put("id", c.getId()); b.put("name", c.getName());
                    b.put("land", c.isLand()); b.put("creature", c.isCreature());
                    if (c.isCreature()) { b.put("p", c.getNetPower()); b.put("t", c.getNetToughness()); List<String> kw = evasion(c); if (!kw.isEmpty()) b.put("kw", kw); }
                    if (c.isTapped()) b.put("tapped", true);
                    if (c.isToken()) b.put("token", true);
                    if (c.isCommander()) b.put("commander", true);
                    if (c.isFaceDown()) b.put("faceDown", true);
                    if (c.getOwner() != p) b.put("owner", c.getOwner().getName());
                    bf.add(b);
                }
                m.put("battlefield", bf);
                ps.add(m);
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("game", index); out.put("when", when); out.put("turn", turn); out.put("players", ps);
            System.out.println("KTLSNAP " + GSON.toJson(out));
        }

        // Every declared attack, with what each attacker could do at that moment: evasion keywords, and
        // whether the defending player could block it at all (Forge's own check, so it counts effects from other cards).
        void attacks() {
            Combat combat = game.getCombat();
            if (combat == null || combat.getAttackers().isEmpty()) return;
            List<Object> list = new ArrayList<>();
            for (Card a : combat.getAttackers()) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", a.getId()); m.put("name", a.getName());
                m.put("p", a.getNetPower()); m.put("t", a.getNetToughness());
                Player def = combat.getDefenderPlayerByAttacker(a);
                if (def != null) {
                    m.put("defender", def.getName());
                    try { if (!CombatUtil.canBeBlocked(a, combat, def)) m.put("unblockable", true); } catch (Throwable ignored) { }
                }
                if (a.isCommander()) m.put("commander", true);
                List<String> kw = evasion(a);
                if (!kw.isEmpty()) m.put("kw", kw);
                list.add(m);
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("game", index); out.put("turn", game.getPhaseHandler().getTurn());
            out.put("player", game.getPhaseHandler().getPlayerTurn().getName()); out.put("attackers", list);
            System.out.println("KTLATTACK " + GSON.toJson(out));
        }

        static final Set<Keyword> EVASION = EnumSet.of(Keyword.FLYING, Keyword.MENACE, Keyword.SHADOW, Keyword.HORSEMANSHIP, Keyword.FEAR,
                Keyword.INTIMIDATE, Keyword.SKULK, Keyword.TRAMPLE, Keyword.LANDWALK, Keyword.INFECT, Keyword.TOXIC, Keyword.POISONOUS, Keyword.WITHER);

        static List<String> evasion(Card c) {
            List<String> out = new ArrayList<>();
            try {
                for (KeywordInterface k : c.getKeywords()) {
                    if (k.getKeyword() == null || !EVASION.contains(k.getKeyword())) continue;
                    String t = k.getTitle() != null && !k.getTitle().isEmpty() ? k.getTitle() : k.getKeyword().toString();
                    if (!out.contains(t)) out.add(t);
                }
                for (StaticAbility sa : c.getStaticAbilities()) {
                    String t = String.valueOf(sa).toLowerCase(Locale.ROOT);
                    // Only the plain "can't be blocked"; "except by creatures with flying" and the like come from keywords already listed.
                    if (t.contains("can't be blocked") && !t.contains(" except ") && !t.contains(" by ") && !out.contains("Can't be blocked")) out.add("Can't be blocked");
                }
            } catch (Throwable ignored) { }
            return out;
        }

        static List<String> names(Iterable<Card> cards) {
            List<String> out = new ArrayList<>();
            for (Card c : cards) out.add(c.isFaceDown() ? "(face-down)" : c.getName());
            return out;
        }
    }
}
