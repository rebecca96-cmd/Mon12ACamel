"""駱駝大賽 Flask 網頁版"""
from flask import Flask, jsonify, render_template, request
import game as g

app = Flask(__name__)
STATE = {"game": None, "log": []}


def reply(ok=True, msg="", code=200):
    gm = STATE["game"]
    data = {"ok": ok, "message": msg, "log": STATE["log"][-200:],
            "state": g.serialize(gm) if gm else None}
    return jsonify(data), code


@app.route("/")
def index():
    return render_template("index.html")


@app.post("/api/new")
def api_new():
    names = [str(n).strip()[:12] for n in (request.get_json(silent=True) or {}).get("names", []) if str(n).strip()]
    if not 1 <= len(names) <= 4:
        return reply(False, "玩家人數需為 1～4 人。", 400)
    STATE["game"] = g.init_game(names)
    order = "、".join(p["name"] for p in STATE["game"]["players"])
    STATE["log"] = ["遊戲開始！", f"順序：{order}"]
    return reply(True, "遊戲開始！")


@app.get("/api/state")
def api_state():
    return reply()


@app.post("/api/action")
def api_action():
    gm = STATE["game"]
    if not gm:
        return reply(False, "尚未開始遊戲。", 400)
    if gm["over"]:
        return reply(False, "遊戲已結束。", 400)
    d = request.get_json(silent=True) or {}
    act, color, kind = d.get("action"), d.get("color"), d.get("kind")
    player = g.current_player(gm)
    if act in ("leg_bet", "final_bet") and color not in g.COLORS:
        return reply(False, "請選擇駱駝顏色。", 400)
    if act == "leg_bet":
        ok, msg = g.action_leg_bet(gm, player, color, kind)
    elif act == "roll":
        ok, msg = g.action_roll_dice(gm, player)
    elif act == "final_bet":
        ok, msg = g.action_final_bet(gm, player, color, kind)
    else:
        return reply(False, "未知的動作。", 400)
    if not ok:
        return reply(False, msg, 400)
    STATE["log"].append(msg)
    STATE["log"] += g.end_turn(gm)
    if gm["over"]:
        w = "、".join(p["name"] for p in g.winners(gm["players"]))
        STATE["log"].append(f"🏆 遊戲結束！優勝：{w}")
    return reply(True, msg)


if __name__ == "__main__":
    app.run(debug=True)
