-- FreshRetailNet-50K, Yangyang Wang 等 (2025), CC BY 4.0，来源及改动见 01.md
select city_id, dt, store_id, sale_amount, stock_hour6_22_cnt, discount, activity_flag,
       hours_sale[7:22] as hourly_sales, hours_stock_status[7:22] as hourly_out
from read_parquet('eval.parquet')
where product_id=19 and store_id in (128,162)
  and dt in ('2024-06-26','2024-06-27')
order by dt, store_id;

with nextday as (
  select city_id, store_id, product_id, dt, sale_amount,
         stock_hour6_22_cnt as hoursout, discount, activity_flag,
         lead(dt::date) over w as next_day,
         lead(stock_hour6_22_cnt) over w as next_out,
         lead(sale_amount) over w as next_sales,
         lead(discount) over w as next_discount,
         lead(activity_flag) over w as next_activity
  from read_parquet('eval.parquet')
  window w as (partition by city_id, store_id, product_id order by dt)
), eligible as (
  select * from nextday
  where sale_amount > 0 and next_day = dt::date + 1
    and activity_flag = 0 and next_activity = 0
    and discount = 1 and next_discount = 1
), pairs as (
  select a.city_id, a.dt, a.product_id, a.sale_amount,
         a.store_id as store_a, b.store_id as store_b,
         a.next_out as out_a, b.next_out as out_b,
         a.next_sales as next_a, b.next_sales as next_b
  from eligible a join eligible b using(city_id, product_id, dt, sale_amount)
  where a.hoursout = 0 and b.hoursout >= 8
), marked as (
  select *, count(*) filter (where out_a = 0 and out_b = 0)
              over (partition by city_id, dt, product_id, sale_amount) as kept
  from pairs
), samples as (
  select '筛选前' as scope, * from marked
  union all
  select '次日均无缺货', * from marked where out_a = 0 and out_b = 0
  union all
  select '筛后组内唯一', * from marked
    where out_a = 0 and out_b = 0 and kept = 1
)
select scope, count(*) as pairs,
       count(*) filter (where next_b > next_a) as b_more,
       count(*) filter (where next_b < next_a) as b_less,
       count(*) filter (where next_b = next_a) as tied,
       count(*) filter (where out_a > 0) as a_out,
       count(*) filter (where out_b > 0) as b_out,
       count(*) filter (where out_a > 0 and out_b > 0) as both_out
from samples group by scope order by pairs desc;
