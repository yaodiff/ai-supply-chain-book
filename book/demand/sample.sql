-- FreshRetailNet-50K, Yangyang Wang 等 (2025), CC BY 4.0，来源及改动见 01.md
with full_days as (
  select city_id, store_id, product_id, dt, hours_sale[7:22] as sales
  from read_parquet('eval.parquet')
  where product_id <> 19 and discount = 1 and activity_flag = 0
    and stock_hour6_22_cnt = 0 and list_sum(hours_stock_status[7:22]) = 0
), chosen as (
  select city_id, store_id, product_id
  from full_days where dt <= '2024-06-29'
  group by all
  having count(distinct dt) = 4 and min(list_sum(sales)) >= 2
  order by city_id, store_id, product_id limit 24
)
select city_id, store_id, product_id, dt, sales
from full_days join chosen using(city_id, store_id, product_id)
order by city_id, store_id, product_id, dt;
