"""駱駝大賽 文字版"""
import random

COLORS = ["紅", "藍", "綠", "黃"]
TRACK_LENGTH = 16             # 賽道格數（終點在第16格之後）
LEG_TICKET_VALUES = [5, 3, 2]  # 分段賭票面額（先拿先贏多）
FINAL_PRIZES = [8, 5, 3, 1]    # 總冠軍/最後一名：第1~4個猜中
START_MONEY = 3


# ===== 一、初始化 =====
def create_players(num):
    players = []
    for i in range(num):
        name = input(f"玩家{i+1}名字：").strip() or f"玩家{i+1}"
        players.append({
            "name": name,
            "color": COLORS[i],
            "money": START_MONEY,
            "leg_tickets": [],
            "pyramids": 0,
            "final_cards": []})
    return players


def assign_bet_cards(players):
    for p in players:
        p["final_cards"] = COLORS.copy()  # 每色一張，可用來押冠軍或最後一名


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


def init_pyramid_tiles():
    return 5  # 每段最多擲5次（實際四顆骰擲完即結束）


# ===== 二、玩家動作 =====
def show_actions():
    print("1. 擲骰   2. 分段賽下注   3. 下注總冠軍/最後一名")


def ask_color(prompt):
    while True:
        c = input(f"{prompt}（{'/'.join(COLORS)}）：").strip()
        if c in COLORS:
            return c
        print("顏色錯誤，請重新輸入。")


def get_player_choice(player):
    while True:
        show_actions()
        c = input(f"{player['name']} 請選擇動作：").strip()
        if c in ("1", "2", "3"):
            return int(c)
        print("請輸入 1、2 或 3。")


def action_leg_bet(game, player):
    print("\n分段賽下注：")
    print("1. 押分段賽最贏")
    print("2. 押分段賽最輸")
    while True:
        kind = input("請選擇下注類型：").strip()
        if kind in ("1", "2"):
            break
        print("請輸入 1 或 2。")
    color = ask_color("請選擇駱駝顏色")
    
    # 依照下注類型取得對應賭票
    bet_type = "winner" if kind == "1" else "loser"
    stack = game["leg_tickets"][bet_type][color]
    if not stack:
        print("這個顏色的賭票已拿完。")
        return False
        
    value = stack.pop(0)
    player["leg_tickets"].append((bet_type, color, value))
    label = "最贏" if kind == "1" else "最輸"
    print(f"{player['name']} 押注 {label}：{color} 駱駝，賭票價值 {value} 元。")
    return True


def action_roll_dice(game, player):
    player["pyramids"] += 1
    color, steps = roll_dice(game["remaining_dice"])
    print(f"擲出 {color} 骰子：{steps} 點")
    move_camel(game["board"], color, steps)
    return True


def action_final_bet(game, player):
    kind = input("押 1.總冠軍 2.最後一名：").strip()
    if kind not in ("1", "2"):
        print("輸入錯誤。")
        return False
    color = ask_color("押哪隻駱駝")
    if color not in player["final_cards"]:
        print("這張卡已用過。")
        return False
    player["final_cards"].remove(color)
    key = "winner" if kind == "1" else "loser"
    game["final_bets"][key].append((player, color))
    print(f"{player['name']} 已蓋牌下注。")
    return True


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
    moving = board[pos][idx:]          # 自己和背上的駱駝
    board[pos] = board[pos][:idx]
    new_pos = min(pos + steps, max(board))
    stack_camel(board, new_pos, moving)


def stack_camel(board, position, camels):
    board[position].extend(camels)     # 疊在最上面


def check_finish(board):
    return any(board[p] for p in board if p > TRACK_LENGTH)


# ===== 四、排名與結算 =====
def get_ranking(board):
    ranking = []
    for pos in sorted(board, reverse=True):
        ranking.extend(reversed(board[pos]))  # 上面的排前面
    return ranking


def is_leg_over(remaining_dice):
    return len(remaining_dice) == 0


def settle_leg(players, ranking):
    print("\n--- 分段結算 ---")

    for p in players:
        for bet_type, color, value in p["leg_tickets"]:

            if bet_type == "winner":
                target = ranking[0]
                label = "最贏"
            else:
                target = ranking[-1]
                label = "最輸"

            if color == target:
                gain = value
            else:
                gain = -1

            p["money"] = max(0, p["money"] + gain)

            print(f"{p['name']} 押{label} {color}票({value}) → {gain:+d}")


def settle_pyramid_tiles(players):
    for p in players:
        if p["pyramids"]:
            p["money"] += p["pyramids"]
            print(f"{p['name']} 金字塔圖板 {p['pyramids']} 塊 → +{p['pyramids']}")


def reset_leg(game):
    game["remaining_dice"] = COLORS.copy()
    game["leg_tickets"] = init_leg_tickets()
    for p in game["players"]:
        p["leg_tickets"] = []
        p["pyramids"] = 0


def settle_final_bets(players, ranking, final_bets):
    print("\n--- 總冠軍 / 最後一名 開獎 ---")
    for key, target in (("winner", ranking[0]), ("loser", ranking[-1])):
        hit = 0
        for p, color in final_bets[key]:
            if color == target:
                gain = FINAL_PRIZES[min(hit, len(FINAL_PRIZES) - 1)]
                hit += 1
            else:
                gain = -1
            p["money"] = max(0, p["money"] + gain)
            label = "總冠軍" if key == "winner" else "最後一名"
            print(f"{p['name']} 押{label} {color} → {gain:+d}")


def decide_winner(players):
    return max(players, key=lambda p: p["money"])


# ===== 五、顯示 =====
def show_board(board):
    print("\n賽道（由下到上）：")
    for pos in range(TRACK_LENGTH + 1):
        mark = "".join(board[pos]) if board[pos] else "."
        print(f"[{pos:2}]{mark}", end=" ")
    over = [c for p in board if p > TRACK_LENGTH for c in board[p]]
    print(f"\n終點：{''.join(over) or '-'}")


def show_status(players):
    for p in players:
        tickets = ",".join(
            f"{'最贏' if t == 'winner' else '最輸'}-{c}{v}"
            for t, c, v in p["leg_tickets"]
        ) or "無"

        print(f"{p['name']}：{p['money']}元 " f"賭票[{tickets}] 圖板{p['pyramids']}")


def show_result(players, winner):
    print("\n===== 最終結果 =====")
    for p in sorted(players, key=lambda p: -p["money"]):
        print(f"{p['name']}：{p['money']} 元")
    print(f"冠軍是 {winner['name']}！")


# ===== 六、流程控制 =====
def play_turn(game, player):
    show_board(game["board"])
    show_status(game["players"])
    print(f"剩餘骰子：{''.join(game['remaining_dice'])}")
    while True:
        choice = get_player_choice(player)
        actions = {1: action_roll_dice, 2: action_leg_bet, 3: action_final_bet}
        if actions[choice](game, player):
            break


def play_leg(game):
    while not is_leg_over(game["remaining_dice"]):
        player = game["players"][game["turn"] % len(game["players"])]
        game["turn"] += 1
        print(f"\n===== 輪到 {player['name']} =====")
        play_turn(game, player)
        if check_finish(game["board"]):
            return True
    return False


def main():
    while True:
        n = input("玩家人數（1-4）：").strip()
        if n in ("1", "2", "3", "4"):
            break
    players = decide_turn_order(create_players(int(n)))
    assign_bet_cards(players)
    print("順序：" + " → ".join(p["name"] for p in players))
    game = {"players": players,"board": init_board(init_camels()),
    "remaining_dice": COLORS.copy(),"leg_tickets": init_leg_tickets(),
    "final_bets": {"winner": [], "loser": []},"turn": 0}
    while True:
        finished = play_leg(game)
        ranking = get_ranking(game["board"])
        settle_leg(players, ranking)
        settle_pyramid_tiles(players)
        if finished:
            break
        reset_leg(game)
        print("\n新的一段開始！")
    show_board(game["board"])
    settle_final_bets(players, ranking, game["final_bets"])
    show_result(players, decide_winner(players))


if __name__ == "__main__":
    main()