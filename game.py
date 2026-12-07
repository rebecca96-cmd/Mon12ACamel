"""駱駝大賽 遊戲邏輯（取自 tkinter 版，規則相同）"""
import random

COLORS = ["紅", "藍", "綠", "黃"]
COLOR_HEX = {"紅": "#e74c3c", "藍": "#3498db", "綠": "#2ecc71", "黃": "#f1c40f"}
TRACK_LENGTH = 16
LEG_TICKET_VALUES = [5, 3, 2]
FINAL_PRIZES = [8, 5, 3, 1]
START_MONEY = 3


# ===== 一、初始化 =====
def create_players(names):
    return [{"name": n, "color": COLORS[i], "money": START_MONEY,
             "leg_tickets": [], "pyramids": 0, "final_cards": []}
            for i, n in enumerate(names)]


def assign_bet_cards(players):
    for p in players:
        p["final_cards"] = COLORS.copy()


def decide_turn_order(players):
    random.shuffle(players)
    return players


def init_camels():
    return COLORS.copy()


def init_stack_order(camels):
    order = camels.copy()
    random.shuffle(order)
    return order  # 由下到上


def init_board(camels):
    board = {i: [] for i in range(TRACK_LENGTH + 4)}
    board[0] = init_stack_order(camels)
    return board


def init_leg_tickets():
    return {"winner": {c: LEG_TICKET_VALUES.copy() for c in COLORS},
            "loser": {c: LEG_TICKET_VALUES.copy() for c in COLORS}}


def init_game(names):
    players = decide_turn_order(create_players(names))
    assign_bet_cards(players)
    return {"players": players, "board": init_board(init_camels()),
            "remaining_dice": COLORS.copy(), "leg_tickets": init_leg_tickets(),
            "final_bets": {"winner": [], "loser": []}, "turn": 0, "over": False}


# ===== 二、玩家動作（回傳 (成功與否, 訊息)） =====
def action_leg_bet(game, player, color, kind):
    if kind not in ("winner", "loser"):
        return False, "分段賽下注類型錯誤。"
    label = "最贏" if kind == "winner" else "最輸"
    stack = game["leg_tickets"][kind][color]
    if not stack:
        return False, f"{color} 駱駝的「{label}」分段賭票已拿完。"
    value = stack.pop(0)
    player["leg_tickets"].append([kind, color, value])
    return True, f"{player['name']} 押分段賽{label}：{color} 駱駝，賭票價值 {value} 元。"


def action_roll_dice(game, player):
    player["pyramids"] += 1
    color, steps = roll_dice(game["remaining_dice"])
    move_camel(game["board"], color, steps)
    return True, f"{player['name']} 拿金字塔圖板，擲出 {color} 骰 {steps} 點。"


def action_final_bet(game, player, color, kind):
    if kind not in ("winner", "loser"):
        return False, "下注種類錯誤。"
    if color not in player["final_cards"]:
        return False, f"你的 {color} 下注卡已經用過了。"
    player["final_cards"].remove(color)
    game["final_bets"][kind].append([game["players"].index(player), color])
    label = "總冠軍" if kind == "winner" else "最後一名"
    return True, f"{player['name']} 蓋牌下注了{label}。"


# ===== 三、骰子與移動 =====
def roll_dice(remaining_dice):
    color = random.choice(remaining_dice)
    remaining_dice.remove(color)
    return color, random.randint(1, 3)


def find_camel(board, color):
    for pos, stack in board.items():
        if color in stack:
            return pos, stack.index(color)


def move_camel(board, color, steps):
    pos, idx = find_camel(board, color)
    moving = board[pos][idx:]
    board[pos] = board[pos][:idx]
    stack_camel(board, min(pos + steps, max(board)), moving)


def stack_camel(board, position, camels):
    board[position].extend(camels)


def check_finish(board):
    return any(board[p] for p in board if p > TRACK_LENGTH)


# ===== 四、排名與結算（回傳訊息列表） =====
def get_ranking(board):
    ranking = []
    for pos in sorted(board, reverse=True):
        ranking.extend(reversed(board[pos]))
    return ranking


def is_leg_over(remaining_dice):
    return len(remaining_dice) == 0


def settle_leg(players, ranking):
    logs = [f"--- 分段結算（最贏 {ranking[0]}、最輸 {ranking[-1]}）---"]
    for p in players:
        for bet_type, color, value in p["leg_tickets"]:
            target = ranking[0] if bet_type == "winner" else ranking[-1]
            label = "最贏" if bet_type == "winner" else "最輸"
            gain = value if color == target else -1
            p["money"] = max(0, p["money"] + gain)
            logs.append(f"{p['name']} 押{label} {color}票({value}) → {gain:+d}")
    return logs


def settle_pyramid_tiles(players):
    logs = []
    for p in players:
        if p["pyramids"]:
            p["money"] += p["pyramids"]
            logs.append(f"{p['name']} 金字塔圖板 {p['pyramids']} 塊 → +{p['pyramids']}")
    return logs


def reset_leg(game):
    game["remaining_dice"] = COLORS.copy()
    game["leg_tickets"] = init_leg_tickets()
    for p in game["players"]:
        p["leg_tickets"] = []
        p["pyramids"] = 0


def settle_final_bets(players, ranking, final_bets):
    logs = ["--- 總冠軍 / 最後一名 開獎 ---"]
    for kind, target, label in (("winner", ranking[0], "總冠軍"),
                                ("loser", ranking[-1], "最後一名")):
        hit = 0
        for idx, color in final_bets[kind]:
            p = players[idx]
            if color == target:
                gain = FINAL_PRIZES[min(hit, len(FINAL_PRIZES) - 1)]
                hit += 1
            else:
                gain = -1
            p["money"] = max(0, p["money"] + gain)
            logs.append(f"{p['name']} 押{label} {color} → {gain:+d}")
    return logs


def decide_winner(players):
    return max(players, key=lambda p: p["money"])


def current_player(game):
    return game["players"][game["turn"] % len(game["players"])]


def end_turn(game):
    """動作完成後呼叫：處理分段結束、遊戲結束，回傳訊息列表"""
    logs = []
    finished = check_finish(game["board"])
    if finished or is_leg_over(game["remaining_dice"]):
        ranking = get_ranking(game["board"])
        logs += settle_leg(game["players"], ranking)
        logs += settle_pyramid_tiles(game["players"])
        if finished:
            logs += settle_final_bets(game["players"], ranking, game["final_bets"])
            game["over"] = True
            return logs
        reset_leg(game)
        logs.append("===== 新的一段開始 =====")
    game["turn"] += 1
    return logs




def winners(players):
    top = max(p["money"] for p in players)
    return [p for p in players if p["money"] == top]


def serialize(game):
    """轉成可 JSON 化的狀態（下注卡內容對其他玩家保密只顯示張數）"""
    b = game["board"]
    return {"players": game["players"],
            "board": [b[i] for i in range(len(b))],
            "track_length": TRACK_LENGTH,
            "remaining_dice": game["remaining_dice"],
            "leg_tickets": game["leg_tickets"],
            "final_bets": {k: [{"player": i, "name": game["players"][i]["name"]} for i, _ in v]
                           for k, v in game["final_bets"].items()},
            "turn": game["turn"], "over": game["over"],
            "current": game["turn"] % len(game["players"]),
            "ranking": get_ranking(b), "colors": COLORS, "color_hex": COLOR_HEX,
            "winners": [p["name"] for p in winners(game["players"])] if game["over"] else []}
