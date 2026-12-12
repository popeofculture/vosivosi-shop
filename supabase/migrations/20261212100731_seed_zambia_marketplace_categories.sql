-- Initial active categories for the Zambia-first VOSIVOSI marketplace.
insert into public.categories(name,slug,description,sort_order,is_active)
values
 ('Electronics','electronics','Consumer electronics and accessories',1,true),
 ('Phones','phones','Mobile phones and phone accessories',2,true),
 ('Fashion','fashion','Clothing, shoes and accessories',3,true),
 ('Home & Kitchen','home-kitchen','Home goods, appliances and kitchen essentials',4,true),
 ('Solar & Power','solar-power','Solar products, inverters and power essentials',5,true),
 ('Groceries','groceries','Food, pantry and household essentials',6,true),
 ('Beauty','beauty','Beauty, personal care and wellness products',7,true),
 ('Sports','sports','Sports, fitness and outdoor products',8,true)
on conflict(slug) do update set name=excluded.name,description=excluded.description,sort_order=excluded.sort_order,is_active=true;
