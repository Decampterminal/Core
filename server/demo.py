"""Illustrative market values used by the paper-trading demo."""

CHANNELS = [
    {"id": "calls", "name": "calls", "description": "Share a thesis and a token address."},
    {"id": "desk", "name": "desk", "description": "Discuss the market with your crew."},
    {"id": "launches", "name": "launches", "description": "Watch new Pump.fun tokens as they launch."},
]

TOKEN_ROWS = [
    ("jup", "Jupiter", "JUP", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
     .6842, 8.16, 2_052_000_000, 3_840_000, 9_200_000, 212_400, "#91a6f5", True),
    ("bonk", "Bonk", "BONK", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
     .00002381, 12.46, 1_910_000_000, 6_050_000, 25_780_000, 589_100, "#eaa56e", True),
    ("pyth", "Pyth Network", "PYTH", "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3",
     .2368, -2.25, 858_600_000, 881_000, 2_380_000, 134_300, "#b7a0f3", False),
]

PROFILES = [
    (.91, .93, .90, .96, .95, .97, .96, 1.04, 1.01, 1.05, .99, 1.00),
    (.83, .84, .86, .84, .92, .86, .95, .99, .94, 1.05, 1.02, 1.00),
    (1.09, 1.07, 1.11, 1.02, 1.04, 1.01, 1.03, .94, .99, .96, 1.02, 1.00),
]


def sample_tokens():
    for row, profile in zip(TOKEN_ROWS, PROFILES):
        token_id, name, symbol, address, price, change, cap, liquidity, volume, holders, color, freeze = row
        yield {
            "id": token_id, "name": name, "symbol": symbol, "address": address,
            "price": price, "change24h": change, "marketCap": cap, "liquidity": liquidity,
            "volume24h": volume, "holders": holders, "color": color, "mintDisabled": True,
            "freezeDisabled": freeze, "history": [round(price * point, 10) for point in profile],
        }


TOKENS = {token["id"]: token for token in sample_tokens()}
