"""可选的原始文件复核。数据出处、许可和转换见 01.md。"""
import csv
import hashlib
import io
import sys
from pathlib import Path

BASE = Path(__file__).parent


def verify_shifts(db):
    """只取两店的四条公开记录。小时起点从零计，原数组下标从一计。"""
    for dt, tag, start, stop in [
        ("2024-06-26", "shift", 6, 22),
        ("2024-06-27", "next", 0, 24),
    ]:
        rows = db.execute(
            """
            select dt, city_id, store_id, product_id, h,
                   hours_sale[h + 1], hours_stock_status[h + 1]
            from raw cross join range(24) as clock(h)
            where city_id = 0 and store_id in (128, 162) and product_id = 19
              and dt = ? and h >= ? and h < ?
            order by store_id, h
            """,
            [dt, start, stop],
        ).fetchall()
        path = BASE / "forms" / f"01-{tag}.csv"
        with path.open(encoding="utf-8-sig", newline="") as f:
            header, *observed = csv.reader(f)
        if header != ["日期", "城市编号", "门店编号", "商品编号", "起始小时", "销量指数", "缺货标记"]:
            raise ValueError(f"{path.name} 表头不符")
        if len(rows) != 2 * (stop - start) or len(observed) != len(rows):
            raise ValueError(f"{path.name} 小时记录数量不符")
        for index, (raw, saved) in enumerate(zip(rows, observed), 2):
            if list(map(str, raw)) != saved:
                raise ValueError(f"{path.name} 第 {index} 行与原始数据不符")
        print(f"{path.name} 共 {len(rows)} 行，与原始数据一致")


def verify(source):
    import duckdb

    assert hashlib.sha256(source.read_bytes()).hexdigest() == (
        "1b118840664280c6b88bffc84c80ee1f54c05d911e354b7599e5da10995e960e"
    )
    db = duckdb.connect()
    db.read_parquet(str(source)).create_view("raw")

    def query(name):
        return (BASE / name).read_text(encoding="utf8").replace(
            "read_parquet('eval.parquet')", "raw"
        )

    print(db.sql("select count(*), min(dt), max(dt) from raw").fetchone())
    for statement in query("pairs.sql").split(";"):
        if statement.strip():
            for row in db.sql(statement).fetchall():
                print(row)
    verify_shifts(db)
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["city", "store", "product", "date", *range(6, 22)])
    for *key, sales in db.sql(query("sample.sql")).fetchall():
        writer.writerow([*key, *(f"{x:.2f}" for x in sales)])
    assert output.getvalue() == (BASE / "sample.csv").read_text(encoding="utf8")
    print("样本逐行一致")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
