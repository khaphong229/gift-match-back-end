\connect catalog_db
BEGIN;
INSERT INTO gift_meaning (slug, name, description, default_quote, is_active)
        VALUES ('suc-khoe', 'Sức khỏe & Dồi dào', 'Chúc người nhận luôn dồi dào sức khỏe, tràn đầy năng lượng và an lành.', 'Món quà thay lời quan tâm chân thành, chúc người thân yêu luôn dồi dào sức khỏe và thư thái.', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, description = EXCLUDED.description, default_quote = EXCLUDED.default_quote;
INSERT INTO gift_meaning (slug, name, description, default_quote, is_active)
        VALUES ('biet-on', 'Biết ơn & Trân quý', 'Thể hiện tấm lòng hiếu thảo, tri ân sâu sắc và trân trọng.', 'Cảm ơn vì đã luôn đồng hành, che chở và dành trọn yêu thương.', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, description = EXCLUDED.description, default_quote = EXCLUDED.default_quote;
INSERT INTO gift_meaning (slug, name, description, default_quote, is_active)
        VALUES ('yeu-thuong', 'Yêu thương & Gắn kết', 'Dành tặng người thương sự ấm áp, ngọt ngào và gắn bó.', 'Mỗi khoảnh khắc bên nhau đều đáng trân trọng và đong đầy hạnh phúc.', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, description = EXCLUDED.description, default_quote = EXCLUDED.default_quote;
INSERT INTO gift_meaning (slug, name, description, default_quote, is_active)
        VALUES ('binh-an', 'Bình an & An yên', 'Cầu chúc cuộc sống an nhiên, tâm hồn thanh thản và mọi điều thuận hòa.', 'Chúc bạn một đời an yên, vạn sự hanh thông và tràn ngập tiếng cười.', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, description = EXCLUDED.description, default_quote = EXCLUDED.default_quote;
INSERT INTO gift_meaning (slug, name, description, default_quote, is_active)
        VALUES ('chuc-mung', 'Chúc mừng & Khởi sắc', 'Chúc mừng những cột mốc quan trọng, khởi đầu may mắn và rực rỡ.', 'Chúc mừng khởi đầu mới vạn sự cát tường, tương lai rộng mở.', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, description = EXCLUDED.description, default_quote = EXCLUDED.default_quote;
INSERT INTO gift_meaning (slug, name, description, default_quote, is_active)
        VALUES ('thang-tien', 'Thăng tiến & Thành công', 'Chúc sự nghiệp hanh thông, công danh thăng tiến và vững bước.', 'Chúc sự nghiệp vững vàng, thăng tiến vượt bậc và chạm tới đỉnh cao.', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, description = EXCLUDED.description, default_quote = EXCLUDED.default_quote;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('cham-soc-suc-khoe', 'Chăm sóc sức khỏe', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('do-an-vat', 'Đồ ăn vặt', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('do-cong-so', 'Đồ công sở', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('do-da', 'Đồ da', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('do-gia-dung', 'Đồ gia dụng', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('me-va-be', 'Mẹ và bé', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('my-pham', 'Mỹ phẩm & Làm đẹp', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('nen-thom', 'Nến thơm thư giãn', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('phu-kien', 'Phụ kiện thời trang', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('thoi-trang', 'Thời trang', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('thu-cong', 'Thủ công mỹ nghệ', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('tra-thao-moc', 'Trà thảo mộc', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('trang-suc', 'Trang sức tinh tế', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('khan-lua', 'Khăn lụa', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('but-ky', 'Bút ký cao cấp', 'INTEREST', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('tet', 'Tết Nguyên Đán', 'OCCASION', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('sinh-nhat', 'Sinh nhật', 'OCCASION', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('20-10', 'Phụ nữ Việt Nam 20/10', 'OCCASION', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('8-3', 'Quốc tế Phụ nữ 8/3', 'OCCASION', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('giang-sinh', 'Giáng sinh Noel', 'OCCASION', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('tan-gia', 'Tân gia nhà mới', 'OCCASION', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('ky-niem', 'Kỷ niệm ngày yêu/cưới', 'OCCASION', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('ky-hop-dong', 'Ký hợp đồng & Khởi nghiệp', 'OCCASION', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('me', 'Mẹ', 'RELATIONSHIP', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('bo', 'Bố', 'RELATIONSHIP', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('nguoi-yeu', 'Người yêu / Bạn đời', 'RELATIONSHIP', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('ban-be', 'Bạn bè', 'RELATIONSHIP', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('dong-nghiep', 'Đồng nghiệp', 'RELATIONSHIP', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('sep', 'Sếp / Cấp trên', 'RELATIONSHIP', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('doi-tac', 'Đối tác kinh doanh', 'RELATIONSHIP', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO tag (slug, name, category, is_active)
        VALUES ('tre-em', 'Trẻ em / Bé yêu', 'RELATIONSHIP', TRUE)
        ON CONFLICT (slug) DO UPDATE
        SET name = EXCLUDED.name, category = EXCLUDED.category;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '57669103624', 'FMSTYLE Áo Len Nữ Cổ Thường V đan dây kẻ viền màu  Freesize Nhiều Màu Siêu Xinh 26100588', 'fmstyle-ao-len-nu-co-thuong-v-an-day-ke-vien-mau-freesize-nhieu-mau-sieu-xinh-26100588-57669103624', '1. MÔ TẢ SẢN PHẨM Áo len nữ kẻ sọc cổ V phối dây là item thời trang dành cho nàng yêu thích phong cách trẻ trung, Cá tính nhưng vẫn nữ tính và dễ thương. Thiết kế nổi bật với họa tiết sọc ngang phối màu tương phản, kết hợp phần cổ len màu kem và dây buộc nơ tạo điểm nhấn độc đáo, giúp outfit thêm th',
            419000, 487209, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mu7l15myuw3q16', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mu7l15myuw3q16"]'::jsonb,
            'https://shopee.vn/product/239437726/57669103624', 'SHOPEE', 'Thiết kế thanh lịch, thoải mái giúp bạn tự tin tỏa sáng, thay lời chúc luôn rạng rỡ và hạnh phúc.',
            4.9, 134, 44, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '57669103624');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '57669103624');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57669103624' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57669103624' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57669103624' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '44022755984', 'Qùa tặng sinh nhật quà tặng thiên nhiên an lành quà sinh dược tặng người yêu tặng mẹ tặng cô giáo', 'qua-tang-sinh-nhat-qua-tang-thien-nhien-an-lanh-qua-sinh-duoc-tang-nguoi-yeu-tang-me-tang-co-giao-44022755984', 'Qùa tặng sinh nhật quà tặng thiên nhiên an lành quà sinh dược tặng người yêu tặng mẹ tặng cô giáo ngày lễ Bạn đang không biết tặng gì cho bạn gái, cho bà, cho mẹ hoặc cho người thân món quà gì vào những dịp lễ quan trong như: Sinh nhật, mồng 8/3, 20/10, valentines (14/2) và những dịp lễ tết. Shop đã',
            199000, 272603, 'https://cf.shopee.vn/file/sg-11134201-824gr-mfdnr4yws9op9c', '["https://cf.shopee.vn/file/sg-11134201-824gr-mfdnr4yws9op9c"]'::jsonb,
            'https://shopee.vn/product/199282415/44022755984', 'SHOPEE', 'Thiết kế thanh lịch, thoải mái giúp bạn tự tin tỏa sáng, thay lời chúc luôn rạng rỡ và hạnh phúc.',
            5.0, 244, 104, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '44022755984');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '44022755984');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44022755984' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44022755984' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44022755984' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44022755984' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44022755984' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44022755984' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44022755984' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44022755984' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44022755984' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '44022755984' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '44022755984' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '2176965825', '500GRAM BỘT NGŨ CỐC SỐNG KHỎE CHO NGƯỜI TẬP GYM - YOGA, NGŨ CỐC,HẠNH NHÂN,HẠT ĐIỀU,ÓC CHÓ,BỘT NGŨ CỐC CÓ XUẤT VAT', '500gram-bot-ngu-coc-song-khoe-cho-nguoi-tap-gym-yoga-ngu-cochanh-nhanhat-ieuoc-chobot-ngu-coc-co-xuat-vat-2176965825', 'Hiện nay trên thị trường có nhiều sản phẩm giả mạo thương hiệu Mẹ Tôm Nông sản sạch, nên quý khách hàng lưu ý là trên bao bì sản phẩm của Mẹ Tôm chính hãng sẽ có thông tin là Công ty TNHH nông sản sạch Mẹ Tôm thì mới đúng là hàng chính hãng của mẹ Tôm. Quý khách vui lòng check đúng sản phẩm để tránh',
            150000, 205479, 'https://cf.shopee.vn/file/vn-11134207-81ztc-msttwnl0e8spc7', '["https://cf.shopee.vn/file/vn-11134207-81ztc-msttwnl0e8spc7"]'::jsonb,
            'https://shopee.vn/product/74151382/2176965825', 'SHOPEE', 'Gửi tặng thức quà tinh túy từ thiên nhiên cùng lời chúc an khang, thịnh vượng đến người trân quý.',
            4.9, 85, 45, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '2176965825');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '2176965825');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'do-an-vat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2176965825' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '2176965825' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '2176965825' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '2176965825' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '724872168', '1 chai Dầu gió đỏ SIANG PURE (cỡ vừa 7cc) chính hãng thái lan', '1-chai-dau-gio-o-siang-pure-co-vua-7cc-chinh-hang-thai-lan-724872168', 'Dầu gió Đỏ Siang pure oil 23 độ - Dầu Nóng Siang Pure Oil chuyên nhức mỏi, đau lưng, đau khớp do tập thể thao hoặc vận động quá sức - Giảm nhanh các triệu chứng nhức đầu, chóng mặt, đau lưng, thấp khớp, bong trật gân. - Giữ ấm thân thể khi bị cảm lạnh. - Với hương thơm nhẹ nhàng, dễ chịu, giúp tinh',
            45000, 45000, 'https://cf.shopee.vn/file/vn-11134207-7qukw-lhbvkipnofn632', '["https://cf.shopee.vn/file/vn-11134207-7qukw-lhbvkipnofn632"]'::jsonb,
            'https://shopee.vn/product/13560045/724872168', 'SHOPEE', 'Món quà thay lời quan tâm chân thành, chúc người thân yêu luôn dồi dào sức khỏe và thư thái.',
            4.95, 178, 88, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '724872168');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '724872168');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '724872168' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '724872168' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '724872168' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '724872168' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '724872168' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '724872168' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '724872168' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '724872168' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '724872168' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '724872168' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '41900708696', 'Set dầu gió ông già Sianpure Thái lan làm quà tặng', 'set-dau-gio-ong-gia-sianpure-thai-lan-lam-qua-tang-41900708696', 'Set dầu ông già hot hit bên thái 🔸Hiệu Siang Pure mấy chế biết hết r pk. Qa thái du lịch ai cũng mua về làm quà cho gia đình đó ạ 🔸Cả set chỉ có quà tặng quý giá từ Thailand ✔️ Dầu gió ✔️ Cao ✔️ Dầu hít 🔸Mua tặng cho ngthan là ý nghĩa lắm ạ. Dầu gió đỏ( hiệu ông già) thailand nổi tiếng khắp châu á,',
            99000, 99000, 'https://cf.shopee.vn/file/vn-11134207-7ra0g-m9phquc8xli2a7', '["https://cf.shopee.vn/file/vn-11134207-7ra0g-m9phquc8xli2a7"]'::jsonb,
            'https://shopee.vn/product/13560045/41900708696', 'SHOPEE', 'Món quà thay lời quan tâm chân thành, chúc người thân yêu luôn dồi dào sức khỏe và thư thái.',
            4.95, 206, 116, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '41900708696');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '41900708696');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41900708696' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41900708696' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41900708696' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41900708696' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41900708696' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41900708696' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41900708696' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41900708696' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41900708696' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41900708696' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '23362386523', '1kg Kẹo Cà Phê Không Đường Mix 8 Vị Chuẩn Loại 1 Coffee CanDy', '1kg-keo-ca-phe-khong-uong-mix-8-vi-chuan-loai-1-coffee-candy-23362386523', 'KẸO CÀ PHÊ ĐEN đến từ ĐÀI LOAN, ĂN THOẢI MÁI Vị cà phê rất nguyên chất, vị ngọt cà phê thuơng nhân tạo. Kẹo cà phê giúp bạn sảng khoái, tỉnh táo, và dễ tập trung tinh thần. --> Cắn đôi hay 3 viên kẹo, ngậm vị cà phê hòa tan vào miệng thơm thơm béo béo béo. 1 lần ăn tầm 2-3 viên sẽ ngon hơn. Các vị:',
            100000, 111111, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lp0b5t8fr80r7f', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lp0b5t8fr80r7f"]'::jsonb,
            'https://shopee.vn/product/52686604/23362386523', 'SHOPEE', 'Thức quà thơm ngon đậm đà hương vị, chúc người nhận luôn vui vẻ, yêu đời và tràn đầy năng lượng.',
            4.85, 33, 43, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '23362386523');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '23362386523');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'tre-em'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'do-an-vat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23362386523' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23362386523' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23362386523' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '15953601883', 'Táo đỏ Hàn Quốc chính hãng SamSung 1KG quà tặng ý nghĩa táo đỏ tân cương Hoà Điền size đại', 'tao-o-han-quoc-chinh-hang-samsung-1kg-qua-tang-y-nghia-tao-o-tan-cuong-hoa-ien-size-ai-15953601883', '✨HTX Vạn An chào Quý Khách Hàng đã ghé thăm shop✨ 💥 TẠI SAO BẠN NÊN CHỌN MUA SẢN PHẨM CỦA HTX VẠN AN ? ✅ Nhiều ưu đãi mua hàng, nhiều mã miễn phí vận chuyển ✅Sản phẩm được HTX trực tiếp trồng cấy nguyên liệu và trực tiếp sản xuất ✅ Sản phẩm đạt tiêu chuẩn ISO 22000 và có kiểm định chất lượng thường',
            120000, 120000, 'https://cf.shopee.vn/file/vn-11134207-7ras8-m3zqd70ct69zd0', '["https://cf.shopee.vn/file/vn-11134207-7ras8-m3zqd70ct69zd0"]'::jsonb,
            'https://shopee.vn/product/226449086/15953601883', 'SHOPEE', 'Món quà dưỡng sinh tinh tế mang lại phút giây thư giãn nhẹ nhàng và nguồn năng lượng an lành.',
            4.95, 143, 103, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '15953601883');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '15953601883');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'do-an-vat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15953601883' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '15953601883' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '15953601883' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '15953601883' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '25574166322', 'Set quà tặng học sinh quà tặng sổ tay ghi chép combo quà tặng sinh nhật  phong cách vintage sang trọng và ý nghĩa', 'set-qua-tang-hoc-sinh-qua-tang-so-tay-ghi-chep-combo-qua-tang-sinh-nhat-phong-cach-vintage-sang-trong-va-y-nghia-25574166322', 'Set quà tặng học sinh quà tặng sổ tay ghi chép combo quà tặng sinh nhật phong cách vintage cực ý nghĩa Một món quà nhỏ khi kết thúc năm học chính là lời động viên, cổ vũ lớn nhất để các con thêm vững bước trong những chặng đường sắp tới!!! Các bạn học sinh rất yêu thích các sản phẩm đáng yêu, nhỏ nh',
            85000, 170000, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lu4rq1p0en81e8', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lu4rq1p0en81e8"]'::jsonb,
            'https://shopee.vn/product/199282415/25574166322', 'SHOPEE', 'Gửi trao sự chỉn chu và lời chúc công việc thuận lợi, gặt hái thật nhiều thành tựu đáng tự hào.',
            4.95, 82, 42, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '25574166322');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '25574166322');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25574166322' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25574166322' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25574166322' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25574166322' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25574166322' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25574166322' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25574166322' AND t.slug = 'do-cong-so'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25574166322' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25574166322' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25574166322' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25574166322' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '1681682269', 'Váy len xinh thời trang công sở Aidenshop váy thiết kế mùa đông', 'vay-len-xinh-thoi-trang-cong-so-aidenshop-vay-thiet-ke-mua-ong-1681682269', '☘️☘️🌹Welcome to my Shop 🌹🌹🌹 👉👉 Cảm ơn khách hàng đã mua hàng tại shop thời gian qua ❤️Váy xinh xắn,thiết kế đẹp nhé, ❤️ Form dáng trẻ trung và đep ,các chị em mặc cực kì xinh ❤️ Váy form dáng nhã nhặn nên rất dễ mặc 👉👉👉Chị em mặc Tu 40-60kg trở xuống ❤️🌹🌹🌹🌹🌹☘️🌹☘️☘️☘️🌹🌹 🌹🌹🌹🌹🌹🌹🌹🌹🌹🌹🌹🌹🌹🌹',
            280000, 280000, 'https://cf.shopee.vn/file/vn-11134207-7ras8-m3smmeklkjb042', '["https://cf.shopee.vn/file/vn-11134207-7ras8-m3smmeklkjb042"]'::jsonb,
            'https://shopee.vn/product/14346466/1681682269', 'SHOPEE', 'Gửi trao sự chỉn chu và lời chúc công việc thuận lợi, gặt hái thật nhiều thành tựu đáng tự hào.',
            4.85, 29, 89, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '1681682269');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '1681682269');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'do-cong-so'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1681682269' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1681682269' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1681682269' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1681682269' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '13691284368', 'Ví Bóp Nữ, Ví đựng thẻ họa tiết Houndstooth Da PU Cao Cấp Siêu HOT sang chảnh V22', 'vi-bop-nu-vi-ung-the-hoa-tiet-houndstooth-da-pu-cao-cap-sieu-hot-sang-chanh-v22-13691284368', '💥 Ví đựng thẻ họa tiết Houndstooth Da PU Cao Cấp Siêu HOT sang chảnh V22 💥 🚚 FREESHIP ĐƠN 50K MÔ TẢ SẢN PHẨM: ♥️ Màu sắc có 3 màu: ĐEN, NÂU, XANH ♥️ Kích thước : 10 x 1 x 8 cm ♥️ Chất liệu: Da PU cao cấp, phong cách nữ tính, trẻ trung, sang chảnh. ♥️ Cấu trúc bên trong nhiều ngăn nhỏ vô cùng tiện dụ',
            89000, 174510, 'https://cf.shopee.vn/file/vn-11134207-7r98o-luiyejghbrbmdc', '["https://cf.shopee.vn/file/vn-11134207-7r98o-luiyejghbrbmdc"]'::jsonb,
            'https://shopee.vn/product/293308941/13691284368', 'SHOPEE', 'Thiết kế sang trọng, bền bỉ thay lời chúc thành công, vững vàng và thăng tiến trên mọi chặng đường.',
            4.95, 128, 88, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '13691284368');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '13691284368');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = 'do-da'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13691284368' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '13691284368' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '13691284368' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '13691284368' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '14603518573', 'Túi xách nữ, Túi da tote nữ đeo chéo đi học cao cấp giá rẻ T27', 'tui-xach-nu-tui-da-tote-nu-eo-cheo-i-hoc-cao-cap-gia-re-t27-14603518573', '💥 Túi da tote nữ đeo chéo đi học bản to đựng nhiều đồ thời trang Hàn Quốc đẹp cao cấp giá rẻ T27 💥 🚚 FREESHIP ĐƠN 50K MÔ TẢ SẢN PHẨM: ✪ Túi da tote nữ đeo chéo đi học bản to đựng nhiều đồ thời trang Hàn Quốc đẹp cao cấp hàng Quảng Châu ✪ Style cực yêu luôn nhé ✪ Kích thước: 27 x 7 x 26cm ✪ Màu sắc:',
            135000, 264706, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lugedwnu30nmf6', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lugedwnu30nmf6"]'::jsonb,
            'https://shopee.vn/product/293308941/14603518573', 'SHOPEE', 'Món quà tinh tế khẳng định phong thái lịch lãm, gửi gắm sự trân trọng và lời chúc may mắn đến bạn.',
            4.95, 83, 93, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '14603518573');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '14603518573');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'do-da'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14603518573' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '14603518573' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '14603518573' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '14603518573' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '43827357745', 'Khăn gấu khăn mặt xếp hình gấu bông xinh xắn quà tặng trang trí cực dễ thương', 'khan-gau-khan-mat-xep-hinh-gau-bong-xinh-xan-qua-tang-trang-tri-cuc-de-thuong-43827357745', 'Khăn gấu khăn mặt xếp hình gấu bông xinh xắn quà tặng trang trí cực dễ thương Đây là một sản phẩm rất dễ thương được sáng tạo từ chiếc khăn mặt gấp khéo léo thành gấu bông xinh xắn rất thích hợp để làm quà tặng cho bé, cho khách hàng, bạn bè hay những người thân yêu, …. ❤Chất liệu: 80%polyester và 2',
            25000, 50000, 'https://cf.shopee.vn/file/vn-11134207-820l4-mifnl1khv7d305', '["https://cf.shopee.vn/file/vn-11134207-820l4-mifnl1khv7d305"]'::jsonb,
            'https://shopee.vn/product/199282415/43827357745', 'SHOPEE', 'Gửi tặng sự tiện ích tinh tế cho không gian sống thêm gọn gàng, ấm cúng và đong đầy hạnh phúc.',
            4.95, 255, 65, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '43827357745');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '43827357745');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43827357745' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '43827357745' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '43827357745' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '43827357745' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '6678300418', 'Băng Gối Xỏ PJ Chính Hãng, Bó Gối Bóng Đá, Băng Gối Thể Thao - ViKi Sport', 'bang-goi-xo-pj-chinh-hang-bo-goi-bong-a-bang-goi-the-thao-viki-sport-6678300418', 'Băng Gối Xỏ PJ Chính Hãng, Bó Gối Bóng Đá, Băng Gối Thể Thao _ ViKi Sport *CÔNG DỤNG SẢN PHẨM BÓ GỐI PJ _ Bó gối PJ _ Bảo vệ khớp gối, sụn chêm và xương bánh chè. *MÔ TẢ SẢN PHẨM: _ Chất liệu thun co giản 4 chiều, thoáng khí không gây khó chịu, bí hơi. _ Bảo vệ khớp gối và xương bánh chè trong hoạt',
            50000, 50000, 'https://cf.shopee.vn/file/158f4983f23b4688aa4d7f4f5b0351a0', '["https://cf.shopee.vn/file/158f4983f23b4688aa4d7f4f5b0351a0"]'::jsonb,
            'https://shopee.vn/product/52267019/6678300418', 'SHOPEE', 'Trao gửi lời chúc tân gia bình an, thịnh vượng qua món đồ gia dụng hữu ích và trang nhã mỗi ngày.',
            4.95, 178, 38, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '6678300418');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '6678300418');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6678300418' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '6678300418' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '6678300418' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '6678300418' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '29502485971', 'Chai trà sữa sáng tạo tiện dụng, lọ nhựa PET vai tròn bầu dẹp dùng một lần', 'chai-tra-sua-sang-tao-tien-dung-lo-nhua-pet-vai-tron-bau-dep-dung-mot-lan-29502485971', 'Chai nước uống trà sữa mới Chất liệu: nhựa PET Công dụng: Dùng đựng đồ uống, trà sữa, nước ngọt, sữa, cà phê, nước hoa quả…. Chai có nắp đậy tiện lợi khi sử dụng, mang đi dễ dàng hay cần di chuyển…. Dung tích 250ml: cao 12,9/ rộng 7,6/ dày 4,9/ đường kính ngoài 2,4/ đường kính trong 1,8cm Dung tích',
            13000, 13542, 'https://cf.shopee.vn/file/sg-11134201-824g6-mpvvppt6gmiq35', '["https://cf.shopee.vn/file/sg-11134201-824g6-mpvvppt6gmiq35"]'::jsonb,
            'https://shopee.vn/product/45267870/29502485971', 'SHOPEE', 'Gửi tặng mẹ bầu sự nâng niu dịu dàng để mỗi ngày thai kỳ đều tràn ngập niềm vui và hạnh phúc.',
            4.85, 231, 91, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '29502485971');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '29502485971');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29502485971' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29502485971' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29502485971' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29502485971' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29502485971' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29502485971' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29502485971' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29502485971' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '25124403073', 'Kẹo mù bóc quà bất ngờ Blind Bag cho bé túi mù hình con vật may mắn ngẫu nhiên làm quà tặng cho bé', 'keo-mu-boc-qua-bat-ngo-blind-bag-cho-be-tui-mu-hinh-con-vat-may-man-ngau-nhien-lam-qua-tang-cho-be-25124403073', 'Kẹo mù bóc quà bất ngờ Blind Bag cho bé túi mù hình con vật may mắn ngẫu nhiên làm quà tặng cho bé Kẹo túi charm quà bí mật, gói đựng món quà may mắn ngẫu nhiên đồ dùng làm quà tặng học sinh Khi đã quá nhàm chán với việc tặng các con sticker mỗi lần đc điểm tốt, thì cho con chọn mở 1-2 chiếc kẹo đồ',
            55000, 55000, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lu5qsbsbg3kh0d', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lu5qsbsbg3kh0d"]'::jsonb,
            'https://shopee.vn/product/199282415/25124403073', 'SHOPEE', 'Chúc bé yêu có những giờ phút vui chơi hào hứng, thỏa sức sáng tạo và khám phá thế giới quanh mình.',
            4.95, 83, 93, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '25124403073');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '25124403073');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25124403073' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25124403073' AND t.slug = 'tre-em'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25124403073' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25124403073' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25124403073' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25124403073' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25124403073' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25124403073' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '1248721659', 'Kem Dưỡng Da mờ Nám Tàn nhang Myda b tuýp 5-15-25 gam nội địa Thái lan', 'kem-duong-da-mo-nam-tan-nhang-myda-b-tuyp-5-15-25-gam-noi-ia-thai-lan-1248721659', '➖Tiện lấy cho mẹ em dùng. Em up lên luôn cho mọi người ai bị nám diện rộng có thể mua dùng nhé. ➖Kem Myda-B đánh bay nám - tàn nhang- đồi mồi... đặc biệt có công dụng no sẹo luôn nha. Ở Thái dân bị rất nhiều nên họ luôn luôn sản xuất ra nhữg loại kem cực hữu ích mà giá tiêu dùng cho dân của họ rất d',
            95000, 95000, 'https://cf.shopee.vn/file/5c4b613bf09f2a4d7e06c2f2ac3e4944', '["https://cf.shopee.vn/file/5c4b613bf09f2a4d7e06c2f2ac3e4944"]'::jsonb,
            'https://shopee.vn/product/13560045/1248721659', 'SHOPEE', 'Chúc bạn luôn giữ mãi nét thanh xuân rạng ngời, làn da mịn màng và nụ cười tươi tắn nhất.',
            4.9, 169, 79, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '1248721659');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '1248721659');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1248721659' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1248721659' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1248721659' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1248721659' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1248721659' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1248721659' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1248721659' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1248721659' AND t.slug = 'nen-thom'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1248721659' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1248721659' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1248721659' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '17396749874', 'Kem Dưỡng Trắng Da Mờ Nám Tàn Nhang Meiduzi Ban ngày và Ban Đêm', 'kem-duong-trang-da-mo-nam-tan-nhang-meiduzi-ban-ngay-va-ban-em-17396749874', '💥💥 Kem MEIDUZI 👉AN TOÀN DỄ CHỊU: Thẩm thấu nhanh không gây bết dính trên da. 💥💥 HIỆU QUẢ ĐEM LẠI: 👉 Chuyên giam các loại mụn (Mụn ẩn, mụn đầu đen, mụn bọc, mụn cám,mụn mủ, mụn dị ứng...) 👉 Phục hồi da hư tổn. 👉 Se khít lổ chân lông. 👉 Làm mịn da, khỏe da, giam thâm mụn, nám, tàn nhang, 👉 Căng bóng v',
            145000, 145000, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lzvglcgcv70tf6', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lzvglcgcv70tf6"]'::jsonb,
            'https://shopee.vn/product/13560045/17396749874', 'SHOPEE', 'Trao gửi hương sắc ngọt ngào thay lời quan tâm chân thành đến người phụ nữ bạn luôn trân quý.',
            4.9, 134, 94, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '17396749874');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '17396749874');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17396749874' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17396749874' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17396749874' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17396749874' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17396749874' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17396749874' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17396749874' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17396749874' AND t.slug = 'nen-thom'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17396749874' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '17396749874' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '17396749874' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '9475159628', 'Sáp thơm phòng thảo mộc và túi thơm hoa khô tự nhiên khử mùi tủ quần áo phòng xe hơi nhà tắm', 'sap-thom-phong-thao-moc-va-tui-thom-hoa-kho-tu-nhien-khu-mui-tu-quan-ao-phong-xe-hoi-nha-tam-9475159628', '🌟✨🌟Shop Trà Hoa Thảo Mộc Vạn An xin kính chào Quý Khách Hàng đã ghé thăm shop🌟✨🌟 Sáp thơm phòng thảo mộc và túi thơm hoa khô tự nhiên khử mùi phòng xe hơi nhà tắm. ✴️Túi thơm thảo mộc nguyên liệu từ thảo mộc hoàn toàn tự nhiên mang lại mùi hương thư giãn, thơm mát mà không bị gắt. Shop đã chọn ra nh',
            20000, 20000, 'https://cf.shopee.vn/file/vn-11134207-7ras8-m4pfz646g97kb2', '["https://cf.shopee.vn/file/vn-11134207-7ras8-m4pfz646g97kb2"]'::jsonb,
            'https://shopee.vn/product/226449086/9475159628', 'SHOPEE', 'Hương thơm dịu nhẹ lan tỏa sự ấm áp, mang đến không gian thư giãn bình yên cho người thương yêu.',
            4.9, 138, 48, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '9475159628');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '9475159628');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'nen-thom'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9475159628' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '9475159628' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '9475159628' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '9165749458', 'Bộ mờ nám tàn nhang Clobetamil G MẪU HỞ mới', 'bo-mo-nam-tan-nhang-clobetamil-g-mau-ho-moi-9165749458', 'Nay công ty cũng cho ra mắt kem bộ hộp giấy tiện lợi Xài bao giảm bớt Nám sạm tàn nhang. Thiết nghĩ mặt mày mà nám tàn nhang thì chắc sẽ tự ti lắm nay có sản phẩm G từ Thái này giảm hẳn 50% thì tại sao lại không dùng ạ 💎Clobetamil G đã làm điều đó như thế nào? *Hydroquinone có công dụng làm sáng da,',
            95000, 95000, 'https://cf.shopee.vn/file/00d0659f2655e1e48cec03d75438fc07', '["https://cf.shopee.vn/file/00d0659f2655e1e48cec03d75438fc07"]'::jsonb,
            'https://shopee.vn/product/13560045/9165749458', 'SHOPEE', 'Món quà tinh tế xoa dịu mọi căng thẳng, thay lời chúc an nhiên và ấm áp gửi đến ngôi nhà bạn.',
            4.9, 218, 78, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '9165749458');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '9165749458');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = 'nen-thom'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9165749458' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '9165749458' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '9165749458' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '7270770573', 'tất nam cao cổ💖FREESHIP💖tất nam cao cấp HANHTATNAM set 3 đôi tất đủ màu', 'tat-nam-cao-cofreeshiptat-nam-cao-cap-hanhtatnam-set-3-oi-tat-u-mau-7270770573', 'Tất Vớ Nam Nữ Cotton Trơn Cổ Cao Hàn Quốc - Tất Vớ Cổ Thấp Unisex Thấm Hút Mồ Hôi Cực Tốt 💨Thích hợp với nhiều loại giày. 💨Chất liệu: Vải bông mềm, nhẹ, thoáng khí, thấm hút mồ hôi. 💨Co dãn 4 chiều, vừa với nhiều cỡ chân. 💨Khử mùi hiệu quả, kháng khuẩn. 💞 Gồm 3 màu: Trắng - Đen - Xám 💨Ngoài công dụn',
            32000, 32000, 'https://cf.shopee.vn/file/c31c987d6034b3942d3acd430bcddd81', '["https://cf.shopee.vn/file/c31c987d6034b3942d3acd430bcddd81"]'::jsonb,
            'https://shopee.vn/product/32886743/7270770573', 'SHOPEE', 'Gửi tặng điểm nhấn thời trang tinh tế, chúc bạn luôn tự tin, rạng rỡ và tỏa sáng theo cách riêng.',
            4.95, 83, 93, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '7270770573');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '7270770573');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7270770573' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '7270770573' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '7270770573' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '1157201177', 'Áo chống nắng dạng khăn choàng cực sang chảnh', 'ao-chong-nang-dang-khan-choang-cuc-sang-chanh-1157201177', 'Sẵn hàng số lượng lớn, sỉ inbox Dành cho người lớn, kiểu khăn choàng tiện dụng cao cấp này 2018 bên em độc quyền phân phối ạ, ở VN chưa ai bán Chất liệu sợi vải thun Spandex không phải vải gió đâu ạ, nhẹ, thấm hút mồ hôi tốt Áo chống nắng Chống tia UV Hàng nhập khẩu có mã vạch Nhiều màu cực đẹp Rất',
            95000, 95000, 'https://cf.shopee.vn/file/eed8f92c2cd259612fc0cdc5e926b944', '["https://cf.shopee.vn/file/eed8f92c2cd259612fc0cdc5e926b944"]'::jsonb,
            'https://shopee.vn/product/62783186/1157201177', 'SHOPEE', 'Gửi tặng điểm nhấn thời trang tinh tế, chúc bạn luôn tự tin, rạng rỡ và tỏa sáng theo cách riêng.',
            4.85, 187, 97, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '1157201177');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '1157201177');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1157201177' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1157201177' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1157201177' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '15429198788', 'Quà 20/11 Set Quà Tặng Thầy Cô Tri Ân Nhà Giáo Việt Nam An Lành Sức Khoẻ Từ Thảo Mộc HTX Vạn An', 'qua-2011-set-qua-tang-thay-co-tri-an-nha-giao-viet-nam-an-lanh-suc-khoe-tu-thao-moc-htx-van-an-15429198788', 'SET QUÀ TẶNG 20/11 VẠN AN – QUÀ TẶNG THẦY CÔ GIÁO VÀ ĐỒNG NGHIỆP Set quà tặng Vạn An kết hợp trà thảo mộc dưỡng nhan cùng những món đồ thiết thực, mang phong cách an lành, tinh tế và gần gũi với thiên nhiên. Phù hợp làm quà tặng mẹ, tặng bà, tặng cô giáo, vợ, người yêu, chị em, đồng nghiệp hoặc khác',
            65000, 65000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mv00f13suf4689', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mv00f13suf4689"]'::jsonb,
            'https://shopee.vn/product/226449086/15429198788', 'SHOPEE', 'Gửi trao tác phẩm thủ công độc đáo thay lời tri ân sâu sắc và chúc người nhận luôn an vui.',
            4.95, 48, 108, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '15429198788');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '15429198788');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '15429198788' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '15429198788' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '15429198788' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '15429198788' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '23576527325', '(Nhùn nhùn)(DOKMA) Khăn tắm xô 6 lớp Dokma chính hãng', 'nhun-nhundokma-khan-tam-xo-6-lop-dokma-chinh-hang-23576527325', 'Với (DOKMA) Khăn tắm xô 6 lớp Dokma, mẹ có thêm lựa chọn khăn và phụ kiện vệ sinh để chuẩn bị đồ dùng hằng ngày. Tiện dùng để lau, thấm hoặc vệ sinh trong sinh hoạt hằng ngày của bé. THÔNG SỐ SẢN PHẨM - Tên sản phẩm: (DOKMA) Khăn tắm xô 6 lớp Dokma - Phiên bản và quy cách thực tế: kiểm tra tại mục p',
            155000, 155000, 'https://cf.shopee.vn/file/vn-11134207-7qukw-lkb8pzozxz8o12', '["https://cf.shopee.vn/file/vn-11134207-7qukw-lkb8pzozxz8o12"]'::jsonb,
            'https://shopee.vn/product/61693326/23576527325', 'SHOPEE', 'Gửi tặng sự tiện ích tinh tế cho không gian sống thêm gọn gàng, ấm cúng và đong đầy hạnh phúc.',
            4.95, 85, 45, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '23576527325');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '23576527325');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23576527325' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23576527325' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23576527325' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23576527325' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '9025384479', 'Trà Đông Trùng Hạ Thảo Dưỡng Nhan 7 Vị Vạn An Hỗ Trợ Làm Đẹp Tăng Cường Sức Khoẻ Ngủ Ngon', 'tra-ong-trung-ha-thao-duong-nhan-7-vi-van-an-ho-tro-lam-ep-tang-cuong-suc-khoe-ngu-ngon-9025384479', '🌸 TRÀ THẢO MỘC DƯỠNG NHAN 7 VỊ – HTX VẠN AN ✨ Bí quyết từ thiên nhiên giúp chăm sóc cơ thể một cách dịu nhẹ và thư giãn Bạn đang tìm kiếm một loại trà thảo mộc vừa thơm ngon, dễ uống lại vừa hỗ trợ cải thiện sức khỏe lành tính mỗi ngày? Trà Dưỡng Nhan 7 Vị của HTX Vạn An là sự lựa chọn hoàn hảo với',
            100000, 100000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mo4uw5zz8ttu8b', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mo4uw5zz8ttu8b"]'::jsonb,
            'https://shopee.vn/product/226449086/9025384479', 'SHOPEE', 'Món quà dưỡng sinh tinh tế mang lại phút giây thư giãn nhẹ nhàng và nguồn năng lượng an lành.',
            4.95, 239, 99, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '9025384479');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '9025384479');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9025384479' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '9025384479' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '9025384479' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '9025384479' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '48807973725', 'Hộp Quà valentine cho nữ bạn gái tặng người yêu sinh nhật kỷ niệm hộp trái tim cao cấp', 'hop-qua-valentine-cho-nu-ban-gai-tang-nguoi-yeu-sinh-nhat-ky-niem-hop-trai-tim-cao-cap-48807973725', 'Quà valentine cho nữ bạn gái tặng người yêu sinh nhật kỷ niệm hộp trái tim cao cấp NS10 Hộp trái tim quà tặng Valentine là một lựa chọn tuyệt vời để thể hiện tình cảm đối với người yêu của bạn trong ngày lễ tình nhân. Với thiết kế sang trọng và đẹp mắt, sản phẩm sẽ chắc chắn khiến người nhận cảm thấ',
            150000, 300000, 'https://cf.shopee.vn/file/sg-11134201-8260b-mmg421twdptvdc', '["https://cf.shopee.vn/file/sg-11134201-8260b-mmg421twdptvdc"]'::jsonb,
            'https://shopee.vn/product/199282415/48807973725', 'SHOPEE', 'Gửi tặng điểm nhấn thời trang tinh tế, chúc bạn luôn tự tin, rạng rỡ và tỏa sáng theo cách riêng.',
            5.0, 235, 45, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '48807973725');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '48807973725');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48807973725' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '48807973725' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '48807973725' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '29465296574', 'Cà phê sữa Kopiko 3 in 1 bịt 20gói nhỏ hàng nội địa Thái Lan', 'ca-phe-sua-kopiko-3-in-1-bit-20goi-nho-hang-noi-ia-thai-lan-29465296574', 'Này ngon vs cuốn thật sự các bác ạ . Cafe kopiko Xuất sứ: Thái lan Trong lượng :480gam quy cách: bịt 20gói Bịch to lắm, 480g, chia thành 20 gói nhỏ ( chuyến trc em bán trăm kaaaa đoá ạ ) CÀ PHÊ SỮA KOPIKO - MANG HƯƠNG VỊ CÀ PHÊ SỮA HÈ PHỐ ĐẾN TẬN CƠ QUAN VÀ NGÔI NHÀ CỦA BẠN - Sở hữu hương vị thơm ng',
            80000, 80000, 'https://cf.shopee.vn/file/vn-11134207-7ras8-m1qjo0wsb32rde', '["https://cf.shopee.vn/file/vn-11134207-7ras8-m1qjo0wsb32rde"]'::jsonb,
            'https://shopee.vn/product/13560045/29465296574', 'SHOPEE', 'Chén trà ấm áp kết nối yêu thương, thay lời tri ân chân thành và chúc người nhận luôn mạnh khỏe.',
            4.9, 84, 94, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '29465296574');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '29465296574');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29465296574' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29465296574' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29465296574' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29465296574' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '26518864004', 'Táo Đỏ Tân Cương Dẻo Ngọt Hộp 950g Hàng Cao Cấp', 'tao-o-tan-cuong-deo-ngot-hop-950g-hang-cao-cap-26518864004', 'Táo đỏ Tân Cương về ngon ngất người lun nha! TÁO ĐỎ TÂN CƯƠNG. AI ĐÃ TỪNG ĐƯỢC ĂN THÌ KO BAO GIỜ QUÊN ĐƯỢC VỊ NGON VÀ GIÁ TRỊ DINH DƯỠNG CỦA TÁO ĐỎ TÂN CƯƠNG 💯💯 -🍃TẠI SAO NÊN ĂN TÁO ĐỎ MỖI NGÀY? Táo đỏ có tính giữ nhiệt, vị cam, giầu chất dinh dưỡng, bởi chứa các thành phần như: prôtêin, lipit, đườn',
            115000, 115000, 'https://cf.shopee.vn/file/vn-11134207-7ras8-m3271p1b9blyd6', '["https://cf.shopee.vn/file/vn-11134207-7ras8-m3271p1b9blyd6"]'::jsonb,
            'https://shopee.vn/product/52686604/26518864004', 'SHOPEE', 'Hương trà thảo mộc thanh khiết thay lời chúc sức khỏe dồi dào, tâm hồn thư thái và bình an.',
            4.95, 14, 24, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '26518864004');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '26518864004');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26518864004' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '26518864004' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '26518864004' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '26518864004' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '23045067621', 'Bông tai nữ giá 1 đôi bông tròn đá chuẩn bạc ta', 'bong-tai-nu-gia-1-oi-bong-tron-a-chuan-bac-ta-23045067621', 'Shop: Bạc kim yến Lâm link shopee : https://shopee.vn/vanthanhcntt04 CHÁT NGAY VỚI SHOP ĐỂ NHẬN ĐƯỢC NHIỀU ƯU ĐÃI 📌Tuyển S ỉ, C T V toàn quốc. ❤ Không vốn. ❤ Không ship hàng. ❤ Không ràng buộc. SHOP CAM KẾT Chất liệu : ☑️ bạc chuẩn tuổi 925,bạc ta ☑️ hàng giống hình 100% ☑️ Có đủ size to nhỏ Chế độ',
            195000, 205263, 'https://cf.shopee.vn/file/vn-11134207-7qukw-lhtvggteq5qd36', '["https://cf.shopee.vn/file/vn-11134207-7qukw-lhtvggteq5qd36"]'::jsonb,
            'https://shopee.vn/product/37893728/23045067621', 'SHOPEE', 'Gửi trao vẻ đẹp thanh lịch cùng lời chúc bình an, hạnh phúc luôn đồng hành bên người thương yêu.',
            4.95, 131, 41, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '23045067621');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '23045067621');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23045067621' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23045067621' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23045067621' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23045067621' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23045067621' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23045067621' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23045067621' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23045067621' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23045067621' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23045067621' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23045067621' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '41732292038', 'Túi Tote Nữ CHSK Big Size Da Mềm Charm Ốc Quế Đeo Vai Công Sở Form Lớn Cao Cấp', 'tui-tote-nu-chsk-big-size-da-mem-charm-oc-que-eo-vai-cong-so-form-lon-cao-cap-41732292038', 'Túi tote nữ CHSK thiết kế big size, phong cách công sở thanh lịch. Chất liệu da PU mềm, form đứng đẹp, quai đeo vai chắc chắn, ngăn chứa rộng rãi đựng được tài liệu A4, laptop 13–14 inch và các vật dụng cá nhân. Điểm nhấn charm ốc quế tạo phong cách trẻ trung, dễ phối đồ khi đi làm, đi học hoặc dạo',
            379000, 379000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mq97kv6ojua793', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mq97kv6ojua793"]'::jsonb,
            'https://shopee.vn/product/10443798/41732292038', 'SHOPEE', 'Món quà dễ thương mang theo sự quan tâm chân thành, mong niềm vui nhỏ bé luôn đồng hành bên bạn.',
            4.95, 48, 58, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '41732292038');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '41732292038');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = 'do-cong-so'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41732292038' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41732292038' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41732292038' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '727940947', 'Dầu cù là Green balm chính hãng Thái lan 10g(1 hũ)', 'dau-cu-la-green-balm-chinh-hang-thai-lan-10g1-hu-727940947', 'Dầu cù là Green Herb Balm Thái Lan Dầu cù là Green_Herb_Balm Thái Lan 👉🏻Mùi thơm dễ chịu, với chiết từ thảo dược thiên nhiên 👉🏻Giảm nhanh các triệu chứng nhức đầu, đau bụng, đau nhức chân tay, các vết trầy xước, côn trùng cắn, say nắng trúng gió... 👉🏻Bảo quản nơi thoáng mát Lưu ý: Sản phẩm có chức n',
            35000, 35000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mpanvl7ci4n5ba', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mpanvl7ci4n5ba"]'::jsonb,
            'https://shopee.vn/product/13560045/727940947', 'SHOPEE', 'Món quà ý nghĩa thay lời tri ân sâu sắc, chúc người nhận luôn an vui và khỏe mạnh dài lâu.',
            4.95, 207, 67, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '727940947');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '727940947');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '727940947' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '727940947' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '727940947' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '727940947' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '727940947' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '727940947' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '727940947' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '727940947' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '727940947' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '727940947' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '14264339629', 'Dầu cù là đen mặt trời đỏ Thái Lan 60gr chính hãng', 'dau-cu-la-en-mat-troi-o-thai-lan-60gr-chinh-hang-14264339629', 'Dầu cù là đen mặt trời đỏ Thái Lan Trọng lượng: 50g Xuất xứ: Thái Lan Nhà sản xuất: Gold Mints Products Co., Ltd Nhà nhập khẩu: Công ty Quý Nam Công dụng: làm giảm: đau lưng, chóng mặt, say tàu xe và các chứng ngứa da, nổi mẩn, vết bầm, da khô và nứt nẻ, các vết côn trùng cắn Cách sử dụng dầu cù là',
            55000, 55000, 'https://cf.shopee.vn/file/70127c1e5c47cd436201b6e6cd04f1fe', '["https://cf.shopee.vn/file/70127c1e5c47cd436201b6e6cd04f1fe"]'::jsonb,
            'https://shopee.vn/product/13560045/14264339629', 'SHOPEE', 'Gửi trao sự chăm sóc ấm áp mỗi ngày, mong bố mẹ và người thương luôn khỏe mạnh, bình an.',
            4.95, 139, 49, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '14264339629');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '14264339629');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14264339629' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14264339629' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14264339629' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14264339629' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14264339629' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14264339629' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14264339629' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '14264339629' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '14264339629' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '14264339629' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '23767706043', '[Tách lẻ, che tên] Đầu thay dao cạo Schick Intuition đầu bơ', 'tach-le-che-ten-au-thay-dao-cao-schick-intuition-au-bo-23767706043', 'Sạch sẽ vi ô lông , dành cho team thích “cạo” ko thích wax Sản phẩm mua từ Úc Hộp 6 chiếc có tách lẻ 1 chiếc . hàng tách lẻ ko có hộp giấy còn nếu khách mua cả hộp là sẽ có cả hộp giấy hãng ạ Em này có gel đầu bơ sẵn bên trong, nên khi xài ko cần dùng kem cạo 🪒🌰 Dao cạo với năm lưỡi linh hoạt để tạo',
            100000, 100000, 'https://cf.shopee.vn/file/vn-11134207-7qukw-lhee6q05hvsi73', '["https://cf.shopee.vn/file/vn-11134207-7qukw-lhee6q05hvsi73"]'::jsonb,
            'https://shopee.vn/product/17463986/23767706043', 'SHOPEE', 'Chúc tổ ấm của bạn luôn rộn ràng niềm vui, ấm áp yêu thương và đủ đầy trong từng khoảnh khắc.',
            4.85, 53, 63, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '23767706043');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '23767706043');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23767706043' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23767706043' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23767706043' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23767706043' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '8496020132', 'Váy yếm bầu thiết kế Aidenshop Đầm bầu đẹp thời trang cao cấp', 'vay-yem-bau-thiet-ke-aidenshop-am-bau-ep-thoi-trang-cao-cap-8496020132', 'Aidenshop là thương hiệu may mặc VÁY YẾM BẦU thiết kế được các mom yêu thích bởi mẫu mã đẹp, hợp thời trang, giá hợp lý, phù hợp với túi tiền của mọi người. Dù là các mẹ bầu yêu thích sự đơn giản, tinh tế, hay những mẹ bầu điệu đà thích sang chảnh, dự tiệc, cũng đều dễ dàng tìm thấy cho mình một mẫu',
            180000, 180000, 'https://cf.shopee.vn/file/3c5e3bd941dcf67c320e7ffa660fa460', '["https://cf.shopee.vn/file/3c5e3bd941dcf67c320e7ffa660fa460"]'::jsonb,
            'https://shopee.vn/product/14346466/8496020132', 'SHOPEE', 'Món quà ấm áp đồng hành cùng mẹ và bé, chúc hai mẹ con luôn khỏe mạnh, bình an từng ngày.',
            4.95, 142, 52, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '8496020132');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '8496020132');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8496020132' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8496020132' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8496020132' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8496020132' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8496020132' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8496020132' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8496020132' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '8496020132' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '8496020132' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '42322749642', 'Set quà tặng 14.2 8.3 20.10 quà tặng khăn lụa cao cấp ý nghĩa tặng Mẹ tặng cô giáo tặng người yêu tặng đồng nghiệp', 'set-qua-tang-142-83-2010-qua-tang-khan-lua-cao-cap-y-nghia-tang-me-tang-co-giao-tang-nguoi-yeu-tang-ong-nghiep-42322749642', '</br>Set quà tặng 14.2 8.3 20.10 quà tặng khăn lụa cao cấp ý nghĩa tặng Mẹ tặng cô giáo tặng người yêu bạn bè Nên chọn món quà nào để vừa ý nghĩa lại thiết thực cho mẹ, bà, cô giáo, bạn bè, người thương, đồng nghiệp nhân các dịp đặc biệt? Đây là một vấn đề làm nhiều bạn đau đầu tìm hiểu, nhất là vào',
            180000, 209302, 'https://cf.shopee.vn/file/sg-11134201-824iy-mfdnxeqvow7h26', '["https://cf.shopee.vn/file/sg-11134201-824iy-mfdnxeqvow7h26"]'::jsonb,
            'https://shopee.vn/product/199282415/42322749642', 'SHOPEE', 'Gửi tặng phong cách tinh tế cùng lời chúc may mắn, tự tin và tràn ngập niềm vui trong cuộc sống.',
            5.0, 152, 62, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '42322749642');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '42322749642');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42322749642' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42322749642' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42322749642' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42322749642' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42322749642' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42322749642' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42322749642' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42322749642' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42322749642' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '42322749642' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '42322749642' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '12235191496', 'Váy bầu thu đông cao cấp Aidenshop đầm bầu thiết kế Quảng Châu sang chảnh', 'vay-bau-thu-ong-cao-cap-aidenshop-am-bau-thiet-ke-quang-chau-sang-chanh-12235191496', 'Aidenshop là thương hiệu may mặc VÁY LEN BẦU thiết kế được các mom yêu thích bởi mẫu mã đẹp, hợp thời trang, giá hợp lý, phù hợp với túi tiền của mọi người. Dù là các mẹ bầu yêu thích sự đơn giản, tinh tế, hay những mẹ bầu điệu đà thích sang chảnh, dự tiệc, cũng đều dễ dàng tìm thấy cho mình một mẫu',
            380000, 380000, 'https://cf.shopee.vn/file/336733d74c02341f8ea0c504b1897999', '["https://cf.shopee.vn/file/336733d74c02341f8ea0c504b1897999"]'::jsonb,
            'https://shopee.vn/product/14346466/12235191496', 'SHOPEE', 'Gửi tặng mẹ bầu sự nâng niu dịu dàng để mỗi ngày thai kỳ đều tràn ngập niềm vui và hạnh phúc.',
            4.95, 256, 116, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '12235191496');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '12235191496');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12235191496' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12235191496' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12235191496' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12235191496' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12235191496' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12235191496' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12235191496' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12235191496' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12235191496' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '43522826727', 'Quà Tặng Khăn Lụa Cao Cấp Cho Nữ Món Quà Ý Nghĩa Tặng Mẹ Tặng Cô Giáo Tặng Người Yêu 20/10 8/3-Lá Tre Shop', 'qua-tang-khan-lua-cao-cap-cho-nu-mon-qua-y-nghia-tang-me-tang-co-giao-tang-nguoi-yeu-2010-83-la-tre-shop-43522826727', 'Quà Tặng Khăn Lụa Cao Cấp Cho Nữ Món Quà Ý Nghĩa Tặng Mẹ Tặng Cô Giáo Tặng Người Yêu 20/10 8/3 Nên chọn món quà nào để vừa ý nghĩa lại thiết thực cho mẹ, bà, cô giáo, bạn bè, người thương, đồng nghiệp nhân các dịp đặc biệt? Đây là một vấn đề làm nhiều bạn đau đầu tìm hiểu, nhất là vào các dịp như ng',
            320000, 571429, 'https://cf.shopee.vn/file/sg-11134201-824gk-mff2qp1xq39ne1', '["https://cf.shopee.vn/file/sg-11134201-824gk-mff2qp1xq39ne1"]'::jsonb,
            'https://shopee.vn/product/199282415/43522826727', 'SHOPEE', 'Trang phục xinh xắn thay lời quan tâm dịu dàng, mong bạn luôn cảm thấy thoải mái và rạng ngời nhất.',
            5.0, 237, 47, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '43522826727');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '43522826727');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43522826727' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43522826727' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43522826727' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43522826727' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43522826727' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43522826727' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43522826727' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43522826727' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '43522826727' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '43522826727' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '43522826727' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '41329467527', 'Nồi hấp điện KAILER -KL-H18- 2 tầng -1200w, chính hãng', 'noi-hap-ien-kailer-kl-h18-2-tang-1200w-chinh-hang-41329467527', '🌼🌼Nồi Hấp Điện Đa Năng 2 Tầng Kailer KL-H18 🔥 ⚙️ Thông số kỹ thuật 🔸 Model: KL-H18 🔸 Kích thước sản phẩm: 36 × 24 × 34 cm 🔸 Điện áp: 220–240V / 50–60Hz 🔸 Công suất: 1200W – làm nóng nhanh, tiết kiệm thời gian 🔸 Dung tích bình chứa nước: 3.5 lít 🔸 Dung tích lồng hấp: 12 lít – đủ cho cả gia đình 4–6 n',
            1150000, 1150000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mm7o77mq66fjc5', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mm7o77mq66fjc5"]'::jsonb,
            'https://shopee.vn/product/121185731/41329467527', 'SHOPEE', 'Chúc tổ ấm của bạn luôn rộn ràng niềm vui, ấm áp yêu thương và đủ đầy trong từng khoảnh khắc.',
            4.95, 37, 47, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '41329467527');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '41329467527');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41329467527' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41329467527' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41329467527' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41329467527' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '4488616254', 'DHA bioisland Bầu 60 v Úc-', 'dha-bioisland-bau-60-v-uc-4488616254', 'Mẹ đang tìm sản phẩm bổ sung dinh dưỡng vừa tiện dùng vừa dễ lựa chọn? DHA bioisland Bầu 60 v Úc có những điểm đáng chú ý: dạng dùng và thành phần khác nhau theo từng phiên bản, phù hợp nhu cầu bổ sung cụ thể. THÔNG SỐ SẢN PHẨM - Tên sản phẩm: DHA bioisland Bầu 60 v Úc - Thành phần, độ tuổi sử dụng,',
            1050000, 1050000, 'https://cf.shopee.vn/file/vn-11134207-7ra0g-mae55p427jk1b4', '["https://cf.shopee.vn/file/vn-11134207-7ra0g-mae55p427jk1b4"]'::jsonb,
            'https://shopee.vn/product/61693326/4488616254', 'SHOPEE', 'Chúc mẹ bầu luôn êm ái, nhẹ nhàng và rạng rỡ trong suốt hành trình thiêng liêng đón bé chào đời.',
            4.9, 14, 74, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '4488616254');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '4488616254');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4488616254' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4488616254' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4488616254' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4488616254' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4488616254' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4488616254' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '4488616254' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '4488616254' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '56407486976', 'Nồi ủ chân không Seka-SK6630 chính hãng', 'noi-u-chan-khong-seka-sk6630-chinh-hang-56407486976', '🔥 NỒI Ủ CHÂN KHÔNG SEKA SK6630 – 7 LÍT - CHÂN ÁI CỦA CÁC CHỊ EM NỘI TRỢ ĐÃ VỀ HÀNG RỒI ĐÂY 🔥 Bạn chỉ cần đun sôi khoảng 5 – 10 phút, sau đó cho vào nồi ủ, thực phẩm sẽ tiếp tục chín mềm nhờ nhiệt giữ lại trong nồi mà không cần đun thêm. Vừa tiết kiệm chi phí, vừa nhàn tênh việc bếp núc. ✨ Thông tin',
            1899000, 1899000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mm2qvwl8giywef', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mm2qvwl8giywef"]'::jsonb,
            'https://shopee.vn/product/121185731/56407486976', 'SHOPEE', 'Món quà ấm áp chăm chút tổ ấm nhỏ, chúc gia đình bạn luôn sum vầy, tiện nghi và ngập tràn tiếng cười.',
            4.95, 236, 96, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '56407486976');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '56407486976');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56407486976' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '56407486976' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '56407486976' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '56407486976' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '48257507296', 'Nồi cơm điện ruột inox Seka-SK1039-2 lít', 'noi-com-ien-ruot-inox-seka-sk1039-2-lit-48257507296', 'Nồi cơm đa năng, nấu cơm thường , nấu cháo, nấu cơm tách đường…. Dung tích 2 lít phù hợp cho gia đình từ 4-8 người Nấu tối đa 1,8kg gạo Ruột nồi bằng inox 304 siêu dày, nặng 1,3kg Đáy dập Vân kim cương nên nấu cơm sẽ ko bị dính Thương hiệu:Seka Moden:SK1039 Công suất:900w Dung tích:2 lít Bảo hành to',
            1799000, 1799000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mm2t2kl1a41t00', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mm2t2kl1a41t00"]'::jsonb,
            'https://shopee.vn/product/121185731/48257507296', 'SHOPEE', 'Món quà ấm áp chăm chút tổ ấm nhỏ, chúc gia đình bạn luôn sum vầy, tiện nghi và ngập tràn tiếng cười.',
            4.9, 56, 116, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '48257507296');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '48257507296');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48257507296' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '48257507296' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '48257507296' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '48257507296' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '5636922579', 'Kem Massage Gừng Ngân Bình 100g - Phiên Bản Nâng Cấp 2026 Cửa Hàng Chính Hãng', 'kem-massage-gung-ngan-binh-100g-phien-ban-nang-cap-2026-cua-hang-chinh-hang-5636922579', 'Kem Massage Gừng Ngân Bình 100g - Phiên Bản Nâng Cấp 2026 Cửa Hàng Chính Hãng [CÔNG DỤNG CHÍNH] - Giúp làm săn chắc da vùng eo, mông, đùi. - Góp phần dưỡng ẩm, làm mềm da. - Hỗ trợ massage chuyên sâu cho vùng bụng, eo, đùi. [ƯU ĐIỂM NỔI BẬT] - Phiên bản nâng cấp 2026: Tối ưu công thức từ mỹ phẩm thi',
            209000, 302899, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mv4jtdzyzax00d', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mv4jtdzyzax00d"]'::jsonb,
            'https://shopee.vn/product/30922474/5636922579', 'SHOPEE', 'Món quà ý nghĩa thay lời tri ân sâu sắc, chúc người nhận luôn an vui và khỏe mạnh dài lâu.',
            4.95, 89, 99, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '5636922579');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '5636922579');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '5636922579' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '5636922579' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '5636922579' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '27821879432', 'Kẹo Socola Đậu Phộng Ít Ngọt Hàng Nội Địa Cao Cấp Mix Vị 500g', 'keo-socola-au-phong-it-ngot-hang-noi-ia-cao-cap-mix-vi-500g-27821879432', 'Ngày sản xuất : in trên bao bì ( 12 tháng kể từ ngày sản xuất ) Lưu ý: ngày ghi trên bao bì là ngày sản xuất Kẹo Socola đậu phộng / Bánh Sandwich Đậu Phộng Socola/ thanh năng lượng món quà ăn vặt biết tặng siêu nghiền. Kẹo Socola đậu phộng hạnh nhân Kẹo sôcôla hạnh nhân đậu phộng là loại kẹo có lớp',
            75000, 75000, 'https://cf.shopee.vn/file/vn-11134207-7ras8-m49rhmpiid2838', '["https://cf.shopee.vn/file/vn-11134207-7ras8-m49rhmpiid2838"]'::jsonb,
            'https://shopee.vn/product/52686604/27821879432', 'SHOPEE', 'Hương vị thơm ngon ngọt ngào mang lại niềm vui giản dị, chúc bạn những phút giây thưởng thức thật trọn vẹn.',
            4.95, 192, 52, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '27821879432');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '27821879432');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '27821879432' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '27821879432' AND t.slug = 'tre-em'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '27821879432' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '27821879432' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '27821879432' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '27821879432' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '27821879432' AND t.slug = 'do-an-vat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '27821879432' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '27821879432' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '27821879432' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '29665487980', 'Chân Váy Công Sở Nữ FMSTYLE  Dài Suông Thanh Lịch – Form Chuẩn, Tôn Dáng, Có Túi Tiện Lợi 26050396', 'chan-vay-cong-so-nu-fmstyle-dai-suong-thanh-lich-form-chuan-ton-dang-co-tui-tien-loi-26050396-29665487980', 'Chân Váy Suông Dài Nữ FMSTYLE SHOP là lựa chọn hoàn hảo cho nàng theo đuổi phong cách thanh lịch, tinh tế và hiện đại. Với form suông dài chuẩn dáng, chất vải cao cấp đứng form nhẹ, đây là mẫu chân váy công sở nữ giúp tôn vòng eo và kéo dài đôi chân, tạo vẻ ngoài sang trọng nhưng vẫn vô cùng trẻ tru',
            279000, 340244, 'https://cf.shopee.vn/file/vn-11134207-820l4-mfl4lwkx5vk88c', '["https://cf.shopee.vn/file/vn-11134207-820l4-mfl4lwkx5vk88c"]'::jsonb,
            'https://shopee.vn/product/239437726/29665487980', 'SHOPEE', 'Gửi trao sự chỉn chu và lời chúc công việc thuận lợi, gặt hái thật nhiều thành tựu đáng tự hào.',
            4.85, 240, 100, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '29665487980');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '29665487980');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'do-cong-so'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29665487980' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29665487980' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29665487980' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29665487980' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '25774352409', 'Túi Xách Nữ Đeo Chéo ( Kèm Ví Mini ) Thời Trang Chất Liệu Da Pu Cao Cấp Siêu Hot Mincloset T50', 'tui-xach-nu-eo-cheo-kem-vi-mini-thoi-trang-chat-lieu-da-pu-cao-cap-sieu-hot-mincloset-t50-25774352409', '💥 Túi xách nữ đeo chéo dáng vuông kèm ví mini thời trang chất liệu da PU cao cấp siêu Hot T50💥 MÔ TẢ SẢN PHẨM: ✪ Túi Thiết kế sang trọng, tinh tế, đơn giản phù hợp với mọi kiểu mix đồ nha 💖 ✪ Kích thước: 19 x 14 x 6cm ✪ Màu sắc: ĐEN ✪ Chất liệu: Da Pu cao cấp mịn tay ✪ Phong cách: Hàn Quốc, trẻ trun',
            130000, 178082, 'https://cf.shopee.vn/file/vn-11134207-7r98o-luj4f44scefm5f', '["https://cf.shopee.vn/file/vn-11134207-7r98o-luj4f44scefm5f"]'::jsonb,
            'https://shopee.vn/product/293308941/25774352409', 'SHOPEE', 'Món quà tinh tế khẳng định phong thái lịch lãm, gửi gắm sự trân trọng và lời chúc may mắn đến bạn.',
            4.95, 169, 29, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '25774352409');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '25774352409');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'do-da'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25774352409' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25774352409' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25774352409' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25774352409' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '29003329885', 'Combo 20-60-80 Khăn mặt nén cao cấp tiện ích, dễ sử dụng', 'combo-20-60-80-khan-mat-nen-cao-cap-tien-ich-de-su-dung-29003329885', 'Khăn tắm nén viên cotton tiện ích, dễ sử dụng – Chất liệu : Khăn MẶT Viên Nén với thành phần 100% Cotton tự nhiên, dễ hút nước, có độ đàn hồi tốt; không lớp hồ dính nên khăn vô cùng sạch cho bạn khi sử dụng. – Hướng đẫn sử dụng : Bạn chỉ cần xé bao bì, rồi cho viên nén vào nước, ngâm chưa đến 2 giây',
            135000, 195652, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lwr268lprv1574', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lwr268lprv1574"]'::jsonb,
            'https://shopee.vn/product/4334263/29003329885', 'SHOPEE', 'Gửi tặng sự tiện ích tinh tế cho không gian sống thêm gọn gàng, ấm cúng và đong đầy hạnh phúc.',
            4.95, 145, 105, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '29003329885');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '29003329885');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29003329885' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29003329885' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29003329885' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29003329885' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '2309712848', 'Quần bầu cạp chéo cotton cao cấp co giãn dáng công sở', 'quan-bau-cap-cheo-cotton-cao-cap-co-gian-dang-cong-so-2309712848', '☘️☘️🌹Welcome to my Shop 🌹🌹🌹 👉👉 Cảm ơn khách hàng đã mua hàng tại shop thời gian qua ❤️Quần cạp v bầu xinh xắn,thiết kế đẹp nhé, ❤️ Form dáng trẻ trung và đep ,các chị em mặc cực kì xinh ❤️Quần cạp v nên rất dễ mặc quần nên rất dễ mặc 👉👉👉Bầu từ bầu bé đến bầu lớn mặc Ok bầu 65kg trở xuống ❤️🌹🌹🌹🌹🌹☘️🌹☘',
            150000, 150000, 'https://cf.shopee.vn/file/2766c750ba53d9d5c3bcd165c7a970a7', '["https://cf.shopee.vn/file/2766c750ba53d9d5c3bcd165c7a970a7"]'::jsonb,
            'https://shopee.vn/product/14346466/2309712848', 'SHOPEE', 'Món quà ấm áp đồng hành cùng mẹ và bé, chúc hai mẹ con luôn khỏe mạnh, bình an từng ngày.',
            4.95, 108, 68, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '2309712848');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '2309712848');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2309712848' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2309712848' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2309712848' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2309712848' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2309712848' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2309712848' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '2309712848' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '2309712848' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '2309712848' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '24884423958', 'Kem giảm mờ nám, trắng da, mờ thâm sạm Yanhee mela cream Thái lan', 'kem-giam-mo-nam-trang-da-mo-tham-sam-yanhee-mela-cream-thai-lan-24884423958', '🌸Mela Cream. Là sản phẩm chuyên nám da dc bệnh viện Yanhee nghiên cứu và sản xuất. Kem nám Yanhee mela cream chiết xuất từ thiên nhiên như cải xoong, rau mầm, cây dâu tằm, nhau thai cừu và các loại vitamin ... nên an toàn cho da và người sử dụng. ✅Giúp làm trắng da, làm mờ các vết thâm nám và tàn nh',
            155000, 155000, 'https://cf.shopee.vn/file/sg-11134201-824ig-mpusxaywv7kf53', '["https://cf.shopee.vn/file/sg-11134201-824ig-mpusxaywv7kf53"]'::jsonb,
            'https://shopee.vn/product/13560045/24884423958', 'SHOPEE', 'Trao gửi hương sắc ngọt ngào thay lời quan tâm chân thành đến người phụ nữ bạn luôn trân quý.',
            4.9, 218, 78, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '24884423958');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '24884423958');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24884423958' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24884423958' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24884423958' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24884423958' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24884423958' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24884423958' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24884423958' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24884423958' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '24884423958' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '24884423958' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '23338507968', 'MelloDerm-HQ 4% chuyên nám tàn nhang đồi mồi chính hãng (Thái Lan)', 'melloderm-hq-4-chuyen-nam-tan-nhang-oi-moi-chinh-hang-thai-lan-23338507968', 'với công dụng chuyên nám, tàn nhang, đồi mồi công dụng vô cùng hiệu quả. Sản phẩm đạt tiêu chuẩn FDA, tiêu chuẩn trong melasma. Sản phẩm xuất xứ từ Thái Lan. – Xuất xứ: Thái Lan – Quy cách: tuýp 7g – Dạng sản phẩm: Dạng kem Nám da, sạm da, tàn nhang, đồi mồi là do tăng quá mức & không đồng đều của h',
            145000, 145000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mpan6myligap28', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mpan6myligap28"]'::jsonb,
            'https://shopee.vn/product/13560045/23338507968', 'SHOPEE', 'Hương thơm dịu nhẹ lan tỏa sự ấm áp, mang đến không gian thư giãn bình yên cho người thương yêu.',
            4.95, 228, 88, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '23338507968');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '23338507968');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = 'nen-thom'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23338507968' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23338507968' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23338507968' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '56765413198', 'Combo Túi hộp quà giấy mặt mica trong quai cói sang trọng đựng quà tặng đựng đồ đa dạng-Lá Tre Shop', 'combo-tui-hop-qua-giay-mat-mica-trong-quai-coi-sang-trong-ung-qua-tang-ung-o-a-dang-la-tre-shop-56765413198', 'Túi hộp quà giấy mặt mica trong quai cói sang trọng đựng quà tặng đựng đồ đa dạng Thông Tin Sản Phẩm Túi Hộp Đựng Quà Cao Cấp 1 Mặt Trong Suốt Quai Cói Nhiều Màu Sắc Sang Trọng - Chất liệu: Giấy ivory in màu 1 mặt - Mặt trước làm từ mica trong suốt - Quai nhựa giả cói - HỘP KHÔNG KÈM NƠ, RƠM - Kích',
            55000, 91667, 'https://cf.shopee.vn/file/th-11134201-81ztg-mrq5okw4dptx3a', '["https://cf.shopee.vn/file/th-11134201-81ztg-mrq5okw4dptx3a"]'::jsonb,
            'https://shopee.vn/product/199282415/56765413198', 'SHOPEE', 'Nét đẹp truyền thống ấm áp mang lại sự bình yên, tinh tế cho không gian sống của người trân quý.',
            4.95, 208, 118, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '56765413198');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '56765413198');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56765413198' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '56765413198' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '56765413198' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '56765413198' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '41458449807', 'Áo Thun Versacee Nam Tay Ngắn Cổ Tròn Chất Liệu Cotton su Co Dãn  -Áo Thun Hoạ Tiết Cao Cấp TUUT', 'ao-thun-versacee-nam-tay-ngan-co-tron-chat-lieu-cotton-su-co-dan-ao-thun-hoa-tiet-cao-cap-tuut-41458449807', 'THÔNG TIN SẢN PHẨM: ✔️ Tên sản phẩm : Áo Thun Versace Nam Tay Ngắn Cổ Tròn Chất Liệu Cotton su ✔️ Xuất xứ : Việt Nam ✔️ Chất liệu: Vải Cottonsu ✔️ Kích cỡ: dưới 55kg ✔️ Màu sắc: Đen, Trắng ✔️ Hoạ tiết: In chữ decal nhiệt chống bể vỡ, bong tróc, độ sắc nét rõ ràng ✔️ Phối đồ: Dễ phối với mọi loại quầ',
            92000, 135294, 'https://cf.shopee.vn/file/vn-11134207-7ras8-mc680ypooygica', '["https://cf.shopee.vn/file/vn-11134207-7ras8-mc680ypooygica"]'::jsonb,
            'https://shopee.vn/product/43806869/41458449807', 'SHOPEE', 'Trang phục xinh xắn thay lời quan tâm dịu dàng, mong bạn luôn cảm thấy thoải mái và rạng ngời nhất.',
            4.95, 67, 27, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '41458449807');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '41458449807');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41458449807' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41458449807' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41458449807' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41458449807' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41458449807' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41458449807' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41458449807' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41458449807' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41458449807' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41458449807' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41458449807' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '25716290848', 'Vợt muỗi tự động Thái Lan cao cấp PEA-720 xuất sứ Thái lan chính hãng', 'vot-muoi-tu-ong-thai-lan-cao-cap-pea-720-xuat-su-thai-lan-chinh-hang-25716290848', '🦟🦟Vợt muỗi Thái Lan cao cấp PAE-720 THAILAND🇹🇭😃🇹🇭 Xuất sứ: Thái Lan ⚡️Năm nào đến mùa muỗi, mùa sốt xuất huyết là nhà em lại tốn xiền tinh dầu cho máy đuổi muỗi Nhật. Công nhận máy đó thì đuổi muỗi quá hiệu quả, nhưng đắt nên em cũng chỉ dám dùng trong phòng ngủ. Còn lại các phòng khác là phải xài e',
            270000, 270000, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lsdgl90wuzt0b9', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lsdgl90wuzt0b9"]'::jsonb,
            'https://shopee.vn/product/13560045/25716290848', 'SHOPEE', 'Nét đẹp truyền thống ấm áp mang lại sự bình yên, tinh tế cho không gian sống của người trân quý.',
            4.95, 108, 68, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '25716290848');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '25716290848');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25716290848' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25716290848' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25716290848' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25716290848' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '12313475619', 'Trà ViênĐường Nâu Vạn An', 'tra-vienuong-nau-van-an-12313475619', 'Trà Viên Ngủ Ngon Đường Phèn Vạn An 🍃 THÀNH PHẦN THẢO MỘC TỰ NHIÊN ✔️ Nụ tam thất: Hỗ trợ thư giãn tinh thần, giúp dễ ngủ, góp phần cân bằng huyết áp ✔️ Tâm sen: Dịu thần kinh, ổn định nhịp tim, hương vị thanh mát dễ uống ✔️ Lạc tiên: Dân gian thường dùng để hỗ trợ giảm lo lắng, mệt mỏi ✔️ Hạt muồng',
            200000, 200000, 'https://cf.shopee.vn/file/vn-11134207-820l4-mexr39u99kav84', '["https://cf.shopee.vn/file/vn-11134207-820l4-mexr39u99kav84"]'::jsonb,
            'https://shopee.vn/product/226449086/12313475619', 'SHOPEE', 'Món quà dưỡng sinh tinh tế mang lại phút giây thư giãn nhẹ nhàng và nguồn năng lượng an lành.',
            4.9, 129, 39, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '12313475619');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '12313475619');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12313475619' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12313475619' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12313475619' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12313475619' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12313475619' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12313475619' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12313475619' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12313475619' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12313475619' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12313475619' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12313475619' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12313475619' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '1555613121', 'Tàu hỏa sắt loại nhiều sắt thiết kế sắc nét, nam châm hút thông minh', 'tau-hoa-sat-loai-nhieu-sat-thiet-ke-sac-net-nam-cham-hut-thong-minh-1555613121', 'Chất liệu: an toàn, không độc hai CÔNG DỤNG - Rèn luyện sự khéo léo, tỉ mỉ: Trong suốt quá trình mày mò lắp ráp, bé sẽ tập tính kiên trì, nhẫn nại. - Kích thích tư duy sáng tạo: giúp bé luyện trí nhớ, tăng khả năng tư duy và phát triển trí não. - Trò chơi giao lưu, kết bạn: Bé không chỉ chơi trò chơ',
            160000, 160000, 'https://cf.shopee.vn/file/ef0b5c303a569c4c5a0e864b6757e8c5', '["https://cf.shopee.vn/file/ef0b5c303a569c4c5a0e864b6757e8c5"]'::jsonb,
            'https://shopee.vn/product/89965307/1555613121', 'SHOPEE', 'Gửi trao vẻ đẹp thanh lịch cùng lời chúc bình an, hạnh phúc luôn đồng hành bên người thương yêu.',
            4.9, 131, 41, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '1555613121');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '1555613121');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1555613121' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1555613121' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1555613121' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1555613121' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1555613121' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1555613121' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1555613121' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1555613121' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1555613121' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1555613121' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '48201547316', 'Gối massage ,mát xa toàn thân OKATO-4 bi to+12 bi bé', 'goi-massage-mat-xa-toan-than-okato-4-bi-to12-bi-be-48201547316', 'Gối mát xa toàn thân Okato là hàng Việt Nam có 6 chức năng, mát xa vãi, cổ , gáy, tay chân, bụng và thắt lưng Gối tổng có 4 bi to và 12 bi bé nên mát xa hiệu quả nhất Xoay ngược , xoay xuôi, xoay nhanh chậm tùy các b chỉnh Dfaay là moden mới nhất',
            355000, 355000, 'https://cf.shopee.vn/file/vn-11134207-820l4-mh5r02vi9ekv0f', '["https://cf.shopee.vn/file/vn-11134207-820l4-mh5r02vi9ekv0f"]'::jsonb,
            'https://shopee.vn/product/121185731/48201547316', 'SHOPEE', 'Món quà ấm áp chăm chút tổ ấm nhỏ, chúc gia đình bạn luôn sum vầy, tiện nghi và ngập tràn tiếng cười.',
            4.9, 76, 36, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '48201547316');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '48201547316');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '48201547316' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '48201547316' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '48201547316' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '48201547316' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '1574499663', '500Gram BỘT NGŨ CỐC CAO CẤP MẸ TÔM 17 LOẠI HẠT - TĂNG CÂN, LỢI SỮA, GIẢM CÂN, NỘI TIẾT TỐ, GYM (CÓ XUẤT HÓA ĐƠN CÔNG TY)', '500gram-bot-ngu-coc-cao-cap-me-tom-17-loai-hat-tang-can-loi-sua-giam-can-noi-tiet-to-gym-co-xuat-hoa-on-cong-ty-1574499663', 'Hiện nay trên thị trường có nhiều sản phẩm giả mạo thương hiệu Mẹ Tôm Nông sản sạch, nên quý khách hàng lưu ý là trên bao bì sản phẩm của Mẹ Tôm chính hãng sẽ có thông tin là Công ty TNHH nông sản sạch Mẹ Tôm thì mới đúng là hàng chính hãng của mẹ Tôm. Quý khách vui lòng check đúng sản phẩm để tránh',
            210000, 328125, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mstmtsct9xq8a6', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mstmtsct9xq8a6"]'::jsonb,
            'https://shopee.vn/product/74151382/1574499663', 'SHOPEE', 'Món quà dưỡng sinh tinh tế mang lại phút giây thư giãn nhẹ nhàng và nguồn năng lượng an lành.',
            4.95, 173, 83, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '1574499663');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '1574499663');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'do-an-vat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1574499663' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1574499663' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1574499663' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1574499663' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '42532295417', 'Túi Tote Nữ CHSK Big Size Công Sở Da Mềm Đeo Vai Form Lớn Đựng Laptop 14 Inch Cao Cấp', 'tui-tote-nu-chsk-big-size-cong-so-da-mem-eo-vai-form-lon-ung-laptop-14-inch-cao-cap-42532295417', 'LỊCH, SANG TRỌNG, CHUẨN CÔNG SỞ Thiết kế tối giản nhưng tinh tế, phù hợp đi làm, đi học, gặp khách hàng hay sử dụng hằng ngày. Form túi đứng đẹp, chất da mềm cao cấp, phối phụ kiện kim loại sang trọng giúp tổng thể thanh lịch và hiện đại. Ưu điểm nổi bật: Form Big Size rộng rãi, đựng vừa laptop 13–1',
            399000, 399000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mq977yopuxvza1', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mq977yopuxvza1"]'::jsonb,
            'https://shopee.vn/product/10443798/42532295417', 'SHOPEE', 'Gửi tặng điểm nhấn thời trang tinh tế, chúc bạn luôn tự tin, rạng rỡ và tỏa sáng theo cách riêng.',
            4.95, 177, 37, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '42532295417');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '42532295417');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = 'do-cong-so'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42532295417' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '42532295417' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '42532295417' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '57571167387', 'Túi Valuancia Dáng đứng Da Togo tặng kèm Túi con 2 quai ML26001', 'tui-valuancia-dang-ung-da-togo-tang-kem-tui-con-2-quai-ml26001-57571167387', 'Em hạ hàng nét dã man 😘💕 Túi basic hot hittt , hàng quai to dày dặn. Loại Vip QC nên các bác vít đơn tẹt gaaa chất siêu đỉnh . 2 dây đeo : 1 bản to - 1 bản nhỏ Kèm ví luôn ạ.',
            380000, 380000, 'https://cf.shopee.vn/file/vn-11134201-81ztc-mv5kq3gt15oof2', '["https://cf.shopee.vn/file/vn-11134201-81ztc-mv5kq3gt15oof2"]'::jsonb,
            'https://shopee.vn/product/10443798/57571167387', 'SHOPEE', 'Phụ kiện sang trọng đồng hành cùng bạn mỗi ngày, thay lời chúc thuận lợi và vạn sự hanh thông.',
            4.9, 147, 107, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '57571167387');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '57571167387');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'do-da'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57571167387' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57571167387' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57571167387' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57571167387' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '22924662285', '{Nhùn nhùn}Chăn hè sợi tre cao cấp Uala rogo kt 100* 120cm siêu mềm', 'nhun-nhunchan-he-soi-tre-cao-cap-uala-rogo-kt-100-120cm-sieu-mem-22924662285', 'Với Chăn hè sợi tre cao cấp Uala rogo kt 100* 120cm siêu mềm, mẹ có thêm lựa chọn đồ dùng mẹ và bé để chuẩn bị đồ dùng hằng ngày. Thiết kế hướng đến thao tác thuận tiện trong sinh hoạt và chăm sóc bé. THÔNG SỐ SẢN PHẨM - Tên sản phẩm: Chăn hè sợi tre cao cấp Uala rogo kt 100* 120cm siêu mềm - Phiên',
            405000, 405000, 'https://cf.shopee.vn/file/vn-11134201-23020-h3nkayaznknvb9', '["https://cf.shopee.vn/file/vn-11134201-23020-h3nkayaznknvb9"]'::jsonb,
            'https://shopee.vn/product/61693326/22924662285', 'SHOPEE', 'Gửi tặng sự tiện ích tinh tế cho không gian sống thêm gọn gàng, ấm cúng và đong đầy hạnh phúc.',
            4.95, 45, 105, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '22924662285');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '22924662285');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22924662285' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22924662285' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22924662285' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22924662285' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '17923556205', 'Đầm bầu công sở thiết kế cao cấp Aidenshop Váy bầu mùa hè suông xinh', 'am-bau-cong-so-thiet-ke-cao-cap-aidenshop-vay-bau-mua-he-suong-xinh-17923556205', 'Aidenshop là thương hiệu may mặc VÁY BẦU thiết kế được các mom yêu thích bởi mẫu mã đẹp, hợp thời trang, giá hợp lý, phù hợp với túi tiền của mọi người. Dù là các mẹ bầu yêu thích sự đơn giản, tinh tế, hay những mẹ bầu điệu đà thích sang chảnh, dự tiệc, cũng đều dễ dàng tìm thấy cho mình một mẫu ĐẦM',
            350000, 350000, 'https://cf.shopee.vn/file/439f7754ea439997ff3bea07000977c5', '["https://cf.shopee.vn/file/439f7754ea439997ff3bea07000977c5"]'::jsonb,
            'https://shopee.vn/product/14346466/17923556205', 'SHOPEE', 'Chúc mẹ bầu luôn êm ái, nhẹ nhàng và rạng rỡ trong suốt hành trình thiêng liêng đón bé chào đời.',
            4.95, 215, 25, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '17923556205');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '17923556205');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17923556205' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17923556205' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17923556205' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17923556205' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17923556205' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17923556205' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17923556205' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '17923556205' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '17923556205' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '19965326112', 'Nước hoa nữ ngọt ngào Scandalll EDP đi hẹn hò', 'nuoc-hoa-nu-ngot-ngao-scandalll-edp-i-hen-ho-19965326112', 'Hương đầu: Cam Đỏ, Quýt Hương giữa: Mật Ong, Hoa Nhài, Hoa Cam, Đào, Hoa Sơn Chi. Hương cuối: Sáp Ong, Caramel, Hoắc Hương, Cam Thảo. Đây là một mùi hương ngọt ngào và béo ngậy nhờ vào nốt hương Mật Ong. Mùi hương ngọt nhưng cực kì mềm mại cuốn hút và dễ thu hút với khác giới.',
            420000, 420000, 'https://cf.shopee.vn/file/vn-11134207-7ras8-m3bg5xylxan52a', '["https://cf.shopee.vn/file/vn-11134207-7ras8-m3bg5xylxan52a"]'::jsonb,
            'https://shopee.vn/product/44538820/19965326112', 'SHOPEE', 'Món quà chăm sóc dịu dàng giúp nàng thêm rạng rỡ, tự tin và tỏa sáng trong mọi khoảnh khắc.',
            4.95, 122, 32, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '19965326112');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '19965326112');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '19965326112' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '19965326112' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '19965326112' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '19965326112' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '19965326112' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '19965326112' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '19965326112' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '19965326112' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '19965326112' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '19965326112' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '316255173', 'Combo 60 chai dầu thái lăn', 'combo-60-chai-dau-thai-lan-316255173', 'Nhìn số lương khách sĩ bên mình đặt là mn biết sản phẩm hiệu quả ntn rồi phải không ạ Nhà bạn nào có người bị xoang mũi, viem mui do thay doi thoi tiet với cả hay cảm cúm , dau nhuc xuong thì mua tinh dầu lăn thảo dược này hiệu quả nhá. Mình có người nhà dùng rồi ok lắm. 🤑🤑 Lốc 12 chai ib mình để đư',
            1350000, 1350000, 'https://cf.shopee.vn/file/7e655894cdbfb2314ba7c4ee5a92a2d5', '["https://cf.shopee.vn/file/7e655894cdbfb2314ba7c4ee5a92a2d5"]'::jsonb,
            'https://shopee.vn/product/13560045/316255173', 'SHOPEE', 'Gửi tặng ánh nến lung linh cùng hương thơm ngọt ngào, chúc cuộc sống của bạn luôn ngập tràn bình an.',
            4.9, 183, 93, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '316255173');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '316255173');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = 'nen-thom'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '316255173' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '316255173' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '316255173' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '42825310680', 'ÁO Hello Kitty Mùa Thu Cardigan Có Mũ Dài Tay Dây Kéo Nữ , ÁO KHOÁC HODIE NỈ COTTON UT', 'ao-hello-kitty-mua-thu-cardigan-co-mu-dai-tay-day-keo-nu-ao-khoac-hodie-ni-cotton-ut-42825310680', '🌸🌸Người mua thông báo: 1. Có bất kỳ câu hỏi nào trước khi đặt hàng. Về kích thước và mọi thứ khác mà bạn lo lắng. Bạn có thể hỏi người bán, chúng tôi hoan nghênh cuộc trò chuyện riêng tư của bạn. 2. Cửa hàng quần áo đã sẵn sàng kho. Sau khi đơn hàng được đặt, nó thường được giao trong vòng 1-2 ngày.',
            125000, 186567, 'https://cf.shopee.vn/file/vn-11134201-820l4-mg3f9pighoum44', '["https://cf.shopee.vn/file/vn-11134201-820l4-mg3f9pighoum44"]'::jsonb,
            'https://shopee.vn/product/43806869/42825310680', 'SHOPEE', 'Món phụ kiện nhỏ xinh tô điểm phong cách mỗi ngày, thay lời chúc may mắn và niềm vui gửi đến bạn.',
            4.85, 190, 100, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '42825310680');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '42825310680');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '42825310680' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '42825310680' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '42825310680' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '25658570586', 'Qùa tặng cao cấp set quà tặng khăn lụa cực sang trọng tặng Mẹ tặng bạn gái nhân dịp sinh nhật 20/10 8/3 14/2 LT04', 'qua-tang-cao-cap-set-qua-tang-khan-lua-cuc-sang-trong-tang-me-tang-ban-gai-nhan-dip-sinh-nhat-2010-83-142-lt04-25658570586', 'Qùa tặng cao cấp set quà tặng khăn lụa cực sang trọng tặng Mẹ tặng bạn gái nhân dịp sinh nhật 20/10 8/3 14/2 LT04 Nên chọn món quà nào để vừa ý nghĩa lại thiết thực cho mẹ, bà, cô giáo, bạn bè, người thương, đồng nghiệp nhân các dịp đặc biệt? Đây là một vấn đề làm nhiều bạn đau đầu tìm hiểu, nhất là',
            155000, 178161, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lynben16q7j589', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lynben16q7j589"]'::jsonb,
            'https://shopee.vn/product/199282415/25658570586', 'SHOPEE', 'Gửi tặng phong cách tinh tế cùng lời chúc may mắn, tự tin và tràn ngập niềm vui trong cuộc sống.',
            5.0, 96, 106, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '25658570586');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '25658570586');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25658570586' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25658570586' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25658570586' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25658570586' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25658570586' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25658570586' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25658570586' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25658570586' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '25658570586' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25658570586' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '25658570586' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '23783840014', 'Sét trang sức lắc tay nhẫn tim chuẩn bạc ta dày dặn', 'set-trang-suc-lac-tay-nhan-tim-chuan-bac-ta-day-dan-23783840014', 'Shop: Bạc kim yến Lâm link shopee : https://shopee.vn/vanthanhcntt04 CHÁT NGAY VỚI SHOP ĐỂ NHẬN ĐƯỢC NHIỀU ƯU ĐÃI 📌Tuyển S ỉ, C T V toàn quốc. ❤ Không vốn. ❤ Không ship hàng. ❤ Không ràng buộc. SHOP CAM KẾT Chất liệu : ☑️ bạc chuẩn tuổi 925,bạc ta ☑️ hàng giống hình 100% ☑️ Có đủ size to nhỏ Chế độ',
            320000, 320000, 'https://cf.shopee.vn/file/vn-11134207-7r98o-ln0zplk9z2l44b', '["https://cf.shopee.vn/file/vn-11134207-7r98o-ln0zplk9z2l44b"]'::jsonb,
            'https://shopee.vn/product/37893728/23783840014', 'SHOPEE', 'Trao gửi yêu thương thuần khiết qua thiết kế tinh xảo, mong niềm vui luôn nở rộ trên môi bạn.',
            4.95, 24, 34, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '23783840014');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '23783840014');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23783840014' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23783840014' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23783840014' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23783840014' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23783840014' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23783840014' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23783840014' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23783840014' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23783840014' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23783840014' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23783840014' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '1818473215', 'Combo 10q thể thao nữ', 'combo-10q-the-thao-nu-1818473215', 'Quần thể thao nữ bo chân phối kẻ - nĂng động - trẻ trung - - phong cách 😍😍😍 ________ 💐 Shop luôn cập nhật mẫu mới liên tục 💐 Mẫu mã đa dạng, đa phong cách từ trẻ em đến người lớn 💐 Bạn cứ việc chọn lựa còn mẫu mã để Shop lo ☺️ 💐 CHẤT LƯỢNG không cần bàn cãi, giá cực hạt dẻ 💯 Hàng tự chụp - y hình 💯',
            750000, 750000, 'https://cf.shopee.vn/file/46953b679e278b02622e9b2c7b76206c', '["https://cf.shopee.vn/file/46953b679e278b02622e9b2c7b76206c"]'::jsonb,
            'https://shopee.vn/product/32886743/1818473215', 'SHOPEE', 'Món quà dưỡng sinh tinh tế mang lại phút giây thư giãn nhẹ nhàng và nguồn năng lượng an lành.',
            4.9, 225, 35, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '1818473215');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '1818473215');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1818473215' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1818473215' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1818473215' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1818473215' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1818473215' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1818473215' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1818473215' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1818473215' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1818473215' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1818473215' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1818473215' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1818473215' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '49869564431', 'Dây chuyền bướm hồng và lắc tay chuẩn bạc ta', 'day-chuyen-buom-hong-va-lac-tay-chuan-bac-ta-49869564431', 'Shop cam kết Chất liệu : ☑️ bạc chuẩn tuổi 925,bạc ta ☑️ hàng giống hình 100% ☑️ Có đủ size to nhỏ Chế độ bảo hành : ☑️ Hàng mới sáng bóng ☑️ Mua bán có hoá đơn giấy đảm bảo của shop ☑️ Bảo hành miễn phí 15-20 ngày đầu xuất sứ : việt nam Nơi sản xuất : xưởng sản xuất vàng bạc Đặc tính bạc là kỵ gió',
            485000, 664384, 'https://cf.shopee.vn/file/vn-11134207-81ztc-muj4mxfkk26d66', '["https://cf.shopee.vn/file/vn-11134207-81ztc-muj4mxfkk26d66"]'::jsonb,
            'https://shopee.vn/product/37893728/49869564431', 'SHOPEE', 'Gửi trao vẻ đẹp thanh lịch cùng lời chúc bình an, hạnh phúc luôn đồng hành bên người thương yêu.',
            4.95, 191, 51, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '49869564431');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '49869564431');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49869564431' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49869564431' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49869564431' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49869564431' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49869564431' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49869564431' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49869564431' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49869564431' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '49869564431' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '49869564431' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '47701349652', 'Chậu ngâm chân massage chân gấp gọn Seka-SK195', 'chau-ngam-chan-massage-chan-gap-gon-seka-sk195-47701349652', '✔️Bồn Ngâm Chân Gấp Gọn SK-195 Con Lăn Tự Động Làm Nóng Và Giữ Ấm Nước, Có Điều Khiển Cầm Tay - Chậu Ngâm ✔️Sau 1 ngày dài phải chịu gánh nặng của cơ thể, đôi chân sẽ trở nên mệt mỏi và về lâu dài sẽ nhanh chóng lão hóa gây ra những bệnh lý tiềm ẩn lâu dài trong cơ thể của bạn. Hoặc người già mắc cá',
            1045000, 1045000, 'https://cf.shopee.vn/file/vn-11134207-820l4-mh0p6ke6rg20b5', '["https://cf.shopee.vn/file/vn-11134207-820l4-mh0p6ke6rg20b5"]'::jsonb,
            'https://shopee.vn/product/121185731/47701349652', 'SHOPEE', 'Món quà thay lời quan tâm chân thành, chúc người thân yêu luôn dồi dào sức khỏe và thư thái.',
            4.9, 162, 72, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '47701349652');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '47701349652');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '47701349652' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '47701349652' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '47701349652' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '47701349652' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '47701349652' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '47701349652' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '47701349652' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '47701349652' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '47701349652' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '47701349652' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '7727620926', '13 bộ dụng cụ tráng bánh cuốn size nồi 27-31cm + 1 gói bột', '13-bo-dung-cu-trang-banh-cuon-size-noi-27-31cm-1-goi-bot-7727620926', 'Bộ dụng cụ tráng bánh cuốn Bộ dụng cụ bánh ướt Bộ dụng cụ làm bánh Khuôn tráng bánh cuốn Khuôn làm bánh cuốn Bột bánh cuốn 400g',
            670000, 670000, 'https://cf.shopee.vn/file/98abeaa4fdae29806bc32a5bbbbb1958', '["https://cf.shopee.vn/file/98abeaa4fdae29806bc32a5bbbbb1958"]'::jsonb,
            'https://shopee.vn/product/45267870/7727620926', 'SHOPEE', 'Trao gửi lời chúc tân gia bình an, thịnh vượng qua món đồ gia dụng hữu ích và trang nhã mỗi ngày.',
            4.9, 186, 46, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '7727620926');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '7727620926');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = 'do-an-vat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7727620926' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '7727620926' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '7727620926' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '7727620926' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '8564657217', 'Quần Tây Nữ Lưng Cao FMSTYLE Công Sở Gấu Bằng 88 Đi Học Đi Làm Chất Tuyết Mưa Cao Cấp 26041150', 'quan-tay-nu-lung-cao-fmstyle-cong-so-gau-bang-88-i-hoc-i-lam-chat-tuyet-mua-cao-cap-26041150-8564657217', '🌟 QUẦN TÂY NỮ LƯNG CAO FMSTYLE SHOP – FORM BAGGY CÔNG SỞ THANH LỊCH, TÔN DÁNG CHUẨN Quần tây nữ FMstyle lưng cao công sở là item không thể thiếu trong tủ đồ của mọi cô nàng hiện đại. Thiết kế quần baggy nữ form đứng tôn dáng, mang lại cảm giác thoải mái – thanh lịch – dễ phối đồ, phù hợp cho cả đi l',
            199000, 248750, 'https://cf.shopee.vn/file/vn-11134207-7ras8-mauyvul0cjb50c', '["https://cf.shopee.vn/file/vn-11134207-7ras8-mauyvul0cjb50c"]'::jsonb,
            'https://shopee.vn/product/239437726/8564657217', 'SHOPEE', 'Món quà thiết thực đồng hành nơi công sở, chúc bạn luôn tràn đầy cảm hứng và thăng tiến rực rỡ.',
            4.95, 227, 37, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '8564657217');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '8564657217');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8564657217' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8564657217' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8564657217' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8564657217' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8564657217' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8564657217' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8564657217' AND t.slug = 'do-cong-so'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8564657217' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '8564657217' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '8564657217' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '8564657217' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '8564657217' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '13291286424', 'Ví nữ ngắn Mini da PU phong cách đơn giản sang chảnh hàng Quảng Châu cao cấp Mincloset V19', 'vi-nu-ngan-mini-da-pu-phong-cach-on-gian-sang-chanh-hang-quang-chau-cao-cap-mincloset-v19-13291286424', '💥Ví ngắn da PU phong cách đơn giản sang chảnh hàng Quảng Châu cao cấp Mincloset V19💥 🚚 FREESHIP ĐƠN 50K MÔ TẢ SẢN PHẨM: ♥️ Màu sắc có 2 màu: ĐEN, NÂU ♥️ Kích thước : 10.5 x 7.5 x 2 cm ♥️ Chất liệu: Da PU cao cấp, phong cách nữ tính, trẻ trung, sang chảnh. ♥️ Style: Korea ✅ Mincloset ĐẢM BẢO : ======',
            120000, 193548, 'https://cf.shopee.vn/file/vn-11134207-7r98o-luiyejghd5w249', '["https://cf.shopee.vn/file/vn-11134207-7r98o-luiyejghd5w249"]'::jsonb,
            'https://shopee.vn/product/293308941/13291286424', 'SHOPEE', 'Thiết kế sang trọng, bền bỉ thay lời chúc thành công, vững vàng và thăng tiến trên mọi chặng đường.',
            4.95, 184, 44, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '13291286424');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '13291286424');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = 'do-da'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13291286424' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '13291286424' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '13291286424' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '13291286424' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '49607335444', 'Nồi cơm điện SATO bảo hành chính hãng 24tháng', 'noi-com-ien-sato-bao-hanh-chinh-hang-24thang-49607335444', 'SATO là thương hiệu Nhật Bản,sản xuất tại Việt Nam Bảo hành 24 tháng toàn quốc -moden12A026.N- công suất 500w- dung tích 1,2lít -Moden :18B101.N -công suất 700w- dung tích 1,8lít Shop sẵn hàng',
            890000, 890000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mlx2k14lebr5fd', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mlx2k14lebr5fd"]'::jsonb,
            'https://shopee.vn/product/121185731/49607335444', 'SHOPEE', 'Món quà ấm áp chăm chút tổ ấm nhỏ, chúc gia đình bạn luôn sum vầy, tiện nghi và ngập tràn tiếng cười.',
            4.95, 204, 64, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '49607335444');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '49607335444');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '49607335444' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '49607335444' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '49607335444' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '49607335444' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '26437045434', 'Mô hình tượng Rồng Bầu Trời trong vua trò chơi cao 29cm', 'mo-hinh-tuong-rong-bau-troi-trong-vua-tro-choi-cao-29cm-26437045434', 'Tên nhân vật : Rồng trắng mắt xanh ️Anime/Manga : Vua trò chơi ️Kích thước : Cao 29cm ngang 24cm ️Chất liệu : Nhựa Pvc ️Sản phẩm có hộp ️Đóng gói: vỏ chống sốc kèm bìa cứng bên ngoài ✔️ Chức năng : Sưu tầm, trang trí, trưng bày, làm quà tặng ⭐Kick thước tham khảo mang tính chất tương đối (do đo lườn',
            990000, 990000, 'https://cf.shopee.vn/file/vn-11134207-7ra0g-mad1o7cysse979', '["https://cf.shopee.vn/file/vn-11134207-7ra0g-mad1o7cysse979"]'::jsonb,
            'https://shopee.vn/product/89965307/26437045434', 'SHOPEE', 'Chúc mẹ bầu luôn êm ái, nhẹ nhàng và rạng rỡ trong suốt hành trình thiêng liêng đón bé chào đời.',
            4.9, 194, 54, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '26437045434');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '26437045434');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26437045434' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26437045434' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26437045434' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26437045434' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26437045434' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26437045434' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '26437045434' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '26437045434' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '56320960860', '(Nhùn nhùn)Thùng Sữa Tươi A2 Full Cream Nguyên Kem 150ml và 200ml/Hộp', 'nhun-nhunthung-sua-tuoi-a2-full-cream-nguyen-kem-150ml-va-200mlhop-56320960860', 'Mẹ đang tìm sữa/dinh dưỡng vừa tiện dùng vừa dễ lựa chọn? Thùng Sữa Tươi A2 Full Cream Nguyên Kem 150ml và 200ml/Hộp có những điểm đáng chú ý: lựa chọn tiện bổ sung vào khẩu phần dinh dưỡng theo độ tuổi và nhu cầu sử dụng. THÔNG SỐ SẢN PHẨM - Tên sản phẩm: Thùng Sữa Tươi A2 Full Cream Nguyên Kem 150',
            1050000, 1050000, 'https://cf.shopee.vn/file/vn-11134201-81ztc-mv09ig6o6gat60', '["https://cf.shopee.vn/file/vn-11134201-81ztc-mv09ig6o6gat60"]'::jsonb,
            'https://shopee.vn/product/61693326/56320960860', 'SHOPEE', 'Món quà chăm sóc dịu dàng giúp nàng thêm rạng rỡ, tự tin và tỏa sáng trong mọi khoảnh khắc.',
            4.9, 120, 80, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '56320960860');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '56320960860');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56320960860' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56320960860' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56320960860' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56320960860' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56320960860' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56320960860' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56320960860' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '56320960860' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '56320960860' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '56320960860' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '17109345961', 'Máy xông tinh dầu (có bán lẻ tinh dầu) đuổi muỗi Fumakilla Nhật Bản', 'may-xong-tinh-dau-co-ban-le-tinh-dau-uoi-muoi-fumakilla-nhat-ban-17109345961', 'Máy xông tinh dầu (có bán lẻ tinh dầu) đuổi muỗi Fumakilla Nhật Bản là lựa chọn đáng cân nhắc khi mẹ tìm sản phẩm vệ sinh và chăm sóc cho bé. Tiện đưa vào thói quen vệ sinh, chăm sóc cá nhân hằng ngày. THÔNG SỐ SẢN PHẨM - Tên sản phẩm: Máy xông tinh dầu (có bán lẻ tinh dầu) đuổi muỗi Fumakilla Nhật',
            220000, 220000, 'https://cf.shopee.vn/file/b008f31ccfd52ab190755c3fb598dc0d', '["https://cf.shopee.vn/file/b008f31ccfd52ab190755c3fb598dc0d"]'::jsonb,
            'https://shopee.vn/product/61693326/17109345961', 'SHOPEE', 'Gửi tặng ánh nến lung linh cùng hương thơm ngọt ngào, chúc cuộc sống của bạn luôn ngập tràn bình an.',
            4.9, 221, 81, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '17109345961');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '17109345961');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = 'nen-thom'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17109345961' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '17109345961' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '17109345961' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '53914230337', 'Áo Khoác Nỉ Nữ FMSTYLE Có Mũ Khóa Kéo In Chữ HELLO DECEMBER Form Croptop Tay Dài 26070692', 'ao-khoac-ni-nu-fmstyle-co-mu-khoa-keo-in-chu-hello-december-form-croptop-tay-dai-26070692-53914230337', 'Áo Khoác Nỉ Nữ FMSTYLE Có Mũ Khóa Kéo In Chữ HELLO DECEMBER Form Croptop Áo khoác nỉ nữ FMSTYLE mang đến phong cách trẻ trung, năng động với thiết kế croptop hiện đại, phù hợp cho những cô nàng yêu thích thời trang casual, dạo phố, đi học hay đi làm trong những ngày thời tiết se lạnh. ⭐ ĐẶC ĐIỂM NỔI',
            409000, 560274, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mubi1fzj7oqybd', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mubi1fzj7oqybd"]'::jsonb,
            'https://shopee.vn/product/239437726/53914230337', 'SHOPEE', 'Gửi tặng điểm nhấn thời trang tinh tế, chúc bạn luôn tự tin, rạng rỡ và tỏa sáng theo cách riêng.',
            4.9, 97, 57, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '53914230337');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '53914230337');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '53914230337' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '53914230337' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '53914230337' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '44863987747', 'Túi Dáng Vuông Đeo Vai Mini Nữ Màu Taupe Basic Sang Trọng Dễ Phối Đồ Hàng Hot Trend', 'tui-dang-vuong-eo-vai-mini-nu-mau-taupe-basic-sang-trong-de-phoi-o-hang-hot-trend-44863987747', 'Túi Đeo Vai Mini Nữ Màu Taupe Basic Sang Trọng Dễ Phối Đồ Hàng Hot Trend Xinhhhhhh quá hẻ 💯 Túi nội địa dáng hotttt trend em bù rồi ạ 🥰🥰🥰 Xịn đẹp lắm nét căng như sony ☺️☺️ ❣️ Size rộng rãi , 3 màu hott nhất như ảnh nhaa , có tặng kèm charm kitty đag hottt bt mua rời mấy chục rùi lại còn tặng thêm v',
            359000, 359000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mqn05oyyl6vhb5', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mqn05oyyl6vhb5"]'::jsonb,
            'https://shopee.vn/product/10443798/44863987747', 'SHOPEE', 'Trang phục xinh xắn thay lời quan tâm dịu dàng, mong bạn luôn cảm thấy thoải mái và rạng ngời nhất.',
            4.95, 257, 67, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '44863987747');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '44863987747');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44863987747' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44863987747' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44863987747' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44863987747' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44863987747' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44863987747' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44863987747' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44863987747' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44863987747' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '44863987747' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '44863987747' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '10977198547', 'Tăng cường sức đề kháng,Tăng cường hệ miễn dịch NOVOMIN SIBERIAN THỰC PHẨM BẢO VỆ SỨC KHOẺ cho bạn', 'tang-cuong-suc-e-khangtang-cuong-he-mien-dich-novomin-siberian-thuc-pham-bao-ve-suc-khoe-cho-ban-10977198547', 'Tăng cường sức đề kháng,Tăng cường hệ miễn dịch NOVOMIN SIBERIAN THỰC PHẨM BẢO VỆ SỨC KHOẺ cho bạn là lựa chọn đáng cân nhắc khi mẹ tìm sản phẩm bổ sung dinh dưỡng cho bé. Dạng dùng và thành phần khác nhau theo từng phiên bản, phù hợp nhu cầu bổ sung cụ thể. THÔNG SỐ SẢN PHẨM - Tên sản phẩm: Tăng cư',
            415000, 415000, 'https://cf.shopee.vn/file/3df3c4a70254ac5e8437ef657f0acef4', '["https://cf.shopee.vn/file/3df3c4a70254ac5e8437ef657f0acef4"]'::jsonb,
            'https://shopee.vn/product/61693326/10977198547', 'SHOPEE', 'Nét đẹp truyền thống ấm áp mang lại sự bình yên, tinh tế cho không gian sống của người trân quý.',
            4.9, 57, 67, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '10977198547');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '10977198547');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10977198547' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '10977198547' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '10977198547' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '10977198547' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '22520769466', 'Combo 4 hoa trà P15 p16 p17 p18', 'combo-4-hoa-tra-p15-p16-p17-p18-22520769466', 'Chất lượng : silicone Màu sắc: hồng hoặc trắng hoặc xanh Kích thước thành phẩm khoảng 2 đến 6cm Kích thước khuôn khoảng 3 đến 7cm Bộ gồm 4 hoa Khuôn chịu nhiệt tốt từ -40 độ C đến 230 độ C Khuôn silicon dùng để làm bánh thạch rau câu, trang trí bánh sinh nhật, bánh trung thu hiện đại, xôi hoa đậu cá',
            200000, 222222, 'https://cf.shopee.vn/file/vn-11134207-7ras8-m1y1fc36yv1713', '["https://cf.shopee.vn/file/vn-11134207-7ras8-m1y1fc36yv1713"]'::jsonb,
            'https://shopee.vn/product/45267870/22520769466', 'SHOPEE', 'Chén trà ấm áp kết nối yêu thương, thay lời tri ân chân thành và chúc người nhận luôn mạnh khỏe.',
            4.9, 226, 86, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '22520769466');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '22520769466');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22520769466' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22520769466' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22520769466' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22520769466' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22520769466' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22520769466' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22520769466' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22520769466' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22520769466' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22520769466' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22520769466' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22520769466' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '9416681721', 'Hàng cao cấp lắc tay full đá bạc bạc s99', 'hang-cao-cap-lac-tay-full-a-bac-bac-s99-9416681721', 'Shop: Bạc kim yến Lâm link shopee : https://shopee.vn/vanthanhcntt04 CHÁT NGAY VỚI SHOP ĐỂ NHẬN ĐƯỢC NHIỀU ƯU ĐÃI 📌Tuyển S ỉ, C T V toàn quốc. ❤ Không vốn. ❤ Không ship hàng. ❤ Không ràng buộc. SHOP CAM KẾT Chất liệu : ☑️ bạc chuẩn tuổi 925,bạc ta ☑️ hàng giống hình 100% ☑️ Có đủ size to nhỏ Chế độ',
            1350000, 1516854, 'https://cf.shopee.vn/file/3ec2bdaa5b548c2414eefc9ce8e7cfc5', '["https://cf.shopee.vn/file/3ec2bdaa5b548c2414eefc9ce8e7cfc5"]'::jsonb,
            'https://shopee.vn/product/37893728/9416681721', 'SHOPEE', 'Gửi trao vẻ đẹp thanh lịch cùng lời chúc bình an, hạnh phúc luôn đồng hành bên người thương yêu.',
            4.95, 231, 41, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '9416681721');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '9416681721');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9416681721' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9416681721' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9416681721' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9416681721' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9416681721' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9416681721' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9416681721' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '9416681721' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '9416681721' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '9416681721' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '13759654924', 'Dầu mát xa - Siberian Pure Herbs Collection Extra Rich Massage Balsam của Siberian', 'dau-mat-xa-siberian-pure-herbs-collection-extra-rich-massage-balsam-cua-siberian-13759654924', 'Với Dầu mát xa - Siberian Pure Herbs Collection Extra Rich Massage Balsam của Siberian, mẹ có thêm lựa chọn đồ dùng mẹ và bé để chuẩn bị đồ dùng hằng ngày. Thiết kế hướng đến thao tác thuận tiện trong sinh hoạt và chăm sóc bé. THÔNG SỐ SẢN PHẨM - Tên sản phẩm: Dầu mát xa - Siberian Pure Herbs Collec',
            242000, 242000, 'https://cf.shopee.vn/file/59f1cbf0837623b8095a325f74046949', '["https://cf.shopee.vn/file/59f1cbf0837623b8095a325f74046949"]'::jsonb,
            'https://shopee.vn/product/61693326/13759654924', 'SHOPEE', 'Món quà thay lời quan tâm chân thành, chúc người thân yêu luôn dồi dào sức khỏe và thư thái.',
            4.9, 184, 44, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '13759654924');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '13759654924');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13759654924' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13759654924' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13759654924' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13759654924' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13759654924' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13759654924' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13759654924' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '13759654924' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '13759654924' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '13759654924' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '41961583756', 'Sét 14 khuôn hoa silicon phong cách Hàn Quốc làm bánh rau câu socola piping gel cao cấp', 'set-14-khuon-hoa-silicon-phong-cach-han-quoc-lam-banh-rau-cau-socola-piping-gel-cao-cap-41961583756', 'KHUÔN SILICON Sét gồm tổng 14 khuôn gồm khuôn hoa và cả khuôn lá Thông tin sản phẩm Màu sắc: Hồng hoặc trắng Kích thước: Xem chi tiết trong hình sản phẩm Chất liệu: Silicon cao cấp, an toàn thực phẩm Công dụng: Khuôn thích hợp dùng để làm: Bánh thạch rau câu Trang trí bánh sinh nhật Bánh trung thu h',
            720000, 757895, 'https://cf.shopee.vn/file/vn-11134207-820l4-mfmjdiirif48b7', '["https://cf.shopee.vn/file/vn-11134207-820l4-mfmjdiirif48b7"]'::jsonb,
            'https://shopee.vn/product/45267870/41961583756', 'SHOPEE', 'Món quà ấm áp chăm chút tổ ấm nhỏ, chúc gia đình bạn luôn sum vầy, tiện nghi và ngập tràn tiếng cười.',
            4.95, 16, 76, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '41961583756');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '41961583756');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = 'do-an-vat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '41961583756' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41961583756' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41961583756' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '41961583756' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '51163392110', 'Túi Tote Nữ CHSK Da Mềm Phối Màu Kem Nâu Đeo Vai Công Sở Cao Cấp', 'tui-tote-nu-chsk-da-mem-phoi-mau-kem-nau-eo-vai-cong-so-cao-cap-51163392110', '‼️ CHSK bigsize e về thêm paste rồi ạ , tông màu hot trend BST mời ce lên đơn 🥰🥰 Dáng bigsize ce ko nên bỏ lỡ em nó , mix đồ siêu chất luôn ý 🥰🥰 Chuẩn tag mác xịn sò size vừa laptop ạ 😋',
            399000, 399000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mq940qt9juvjaa', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mq940qt9juvjaa"]'::jsonb,
            'https://shopee.vn/product/10443798/51163392110', 'SHOPEE', 'Món quà dễ thương mang theo sự quan tâm chân thành, mong niềm vui nhỏ bé luôn đồng hành bên bạn.',
            4.95, 120, 30, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '51163392110');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '51163392110');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = 'do-cong-so'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51163392110' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '51163392110' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '51163392110' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '57259232063', 'BST NEW Túi Da Đan size 20cm dáng Cốp mini cực xinh', 'bst-new-tui-da-an-size-20cm-dang-cop-mini-cuc-xinh-57259232063', 'Mời chị em ngắm em túi đan thủ công - hàng thiết kế nên chắc tayy đẹp lắm nha! Dáng cluth nè thì ko bao h lo lỗi mốt nè Có dây đeo chéo ạ Đen / trắng / nâu coffe / nâu nhạt',
            379000, 379000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mntkxjosc1s5c3', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mntkxjosc1s5c3"]'::jsonb,
            'https://shopee.vn/product/10443798/57259232063', 'SHOPEE', 'Phụ kiện sang trọng đồng hành cùng bạn mỗi ngày, thay lời chúc thuận lợi và vạn sự hanh thông.',
            4.9, 73, 83, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '57259232063');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '57259232063');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'do-da'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57259232063' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57259232063' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57259232063' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57259232063' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '40279663429', 'Nồi cơm điện Seka-SK1029-1,6lít nấu cơm, nấu cháo, nấu cơm tách đường…', 'noi-com-ien-seka-sk1029-16lit-nau-com-nau-chao-nau-com-tach-uong-40279663429', '❤️❤️Đẹp mãn nhãn luôn các chị ạ 🥰🥰 NỒI CƠM TÁCH ĐƯỜNG SEKA DUNG TÍCH 1,6L SK1029 - Màn hình cảm ứng, khả năng giữ ấm lên đến 12 tiếng. 💡 Không phải ngẫu nhiên mà chiếc nồi này đang “làm mưa làm gió” trong căn bếp Việt! Nồi cơm điện tách đường là thiết bị điện gia dụng hiện đại đã và đang rất được ng',
            1599000, 1599000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mmhmidn6328665', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mmhmidn6328665"]'::jsonb,
            'https://shopee.vn/product/121185731/40279663429', 'SHOPEE', 'Gửi tặng sự tiện ích tinh tế cho không gian sống thêm gọn gàng, ấm cúng và đong đầy hạnh phúc.',
            4.9, 189, 49, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '40279663429');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '40279663429');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '40279663429' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '40279663429' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '40279663429' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '40279663429' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '50362797389', '(Nhùn nhùn)Ghế Ô Tô Maple&Co Booster - Chuẩn An Toàn i-Size R129, ISOFIX - Chính Hãng', 'nhun-nhunghe-o-to-mapleco-booster-chuan-an-toan-i-size-r129-isofix-chinh-hang-50362797389', 'Ghế Ô Tô Maple&Co Booster - Chuẩn An Toàn i-Size R129, ISOFIX là lựa chọn đáng cân nhắc khi mẹ tìm ghế/dụng cụ ngồi cho bé cho bé. Hỗ trợ bố trí không gian ngồi hoặc ăn dặm gọn gàng, thuận tiện hơn. THÔNG SỐ SẢN PHẨM - Tên sản phẩm: Ghế Ô Tô Maple&Co Booster - Chuẩn An Toàn i-Size R129, ISOFIX - Phi',
            2690000, 2690000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mpvyvp0r11cc27', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mpvyvp0r11cc27"]'::jsonb,
            'https://shopee.vn/product/61693326/50362797389', 'SHOPEE', 'Chúc bé yêu có những giờ phút vui chơi hào hứng, thỏa sức sáng tạo và khám phá thế giới quanh mình.',
            4.95, 149, 109, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '50362797389');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '50362797389');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '50362797389' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '50362797389' AND t.slug = 'tre-em'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '50362797389' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '50362797389' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '50362797389' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '50362797389' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '50362797389' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '50362797389' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '28013942207', 'Áo Khoác Gió Nữ FMSTYLE Có Mũ Chất Gió Nhẹ Freesize – Siêu Xinh, Dễ Phối, Chống Nắng Tốt 26030186', 'ao-khoac-gio-nu-fmstyle-co-mu-chat-gio-nhe-freesize-sieu-xinh-de-phoi-chong-nang-tot-26030186-28013942207', 'Áo Khoác Gió Nữ FMSTYLE Có Mũ Form Gọn Freesize – chiếc áo “quốc dân” cho mọi cô nàng năng động. Thiết kế trẻ trung, dễ phối đồ, vừa giúp chống nắng hiệu quả, vừa tạo phong cách thời trang cá tính. ------------------------------------ I. MÔ TẢ SẢN PHẨM - Màu: Đỏ, kem, xám, đen - Chất liệu: Vải dù -',
            249000, 327632, 'https://cf.shopee.vn/file/vn-11134207-7ras8-mb2bl0giecwo95', '["https://cf.shopee.vn/file/vn-11134207-7ras8-mb2bl0giecwo95"]'::jsonb,
            'https://shopee.vn/product/239437726/28013942207', 'SHOPEE', 'Trao gửi sự tinh tế và tiện dụng mỗi ngày, chúc người thương yêu luôn tươi tắn và hạnh phúc.',
            4.85, 217, 27, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '28013942207');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '28013942207');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '28013942207' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '28013942207' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '28013942207' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '26705026047', 'Lắc tay nữ bạc thật lắc xoắn mix phụ kiện mặt cỏ 4 lá đá', 'lac-tay-nu-bac-that-lac-xoan-mix-phu-kien-mat-co-4-la-a-26705026047', 'Shop: Bạc kim yến Lâm link shopee : https://shopee.vn/vanthanhcntt04 CHÁT NGAY VỚI SHOP ĐỂ NHẬN ĐƯỢC NHIỀU ƯU ĐÃI 📌Tuyển S ỉ, C T V toàn quốc. ❤ Không vốn. ❤ Không ship hàng. ❤ Không ràng buộc. SHOP CAM KẾT Chất liệu : ☑️ bạc chuẩn tuổi 925,bạc ta ☑️ hàng giống hình 100% ☑️ Có đủ size to nhỏ Chế độ',
            850000, 923913, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lxkkl7ieqo614e', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lxkkl7ieqo614e"]'::jsonb,
            'https://shopee.vn/product/37893728/26705026047', 'SHOPEE', 'Điểm nhấn lấp lánh tôn vinh nét duyên dáng, thay lời nhắn nhủ trân trọng dành riêng cho bạn.',
            4.95, 57, 67, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '26705026047');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '26705026047');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26705026047' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26705026047' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26705026047' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26705026047' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26705026047' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26705026047' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26705026047' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26705026047' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26705026047' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '26705026047' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '26705026047' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '22162165434', 'Quần Ngắn Nữ Đạp Xe SANTIC – Quần Thể Thao Có Đệm Mông 3D – Thoáng Khí, Co Giãn (Viền Hồng)', 'quan-ngan-nu-ap-xe-santic-quan-the-thao-co-em-mong-3d-thoang-khi-co-gian-vien-hong-22162165434', 'Quần nữ thể thao đi đạp xe SANTIC (viền Hồng) - Thương hiệu: SANTIC - Dành cho: Nữ - Chất liệu: 80% cotton, 20% Spandex - Đặc điểm: Chống mồ hôi, Khô nhanh, Bảo vệ tia cực tím, Phản chiếu - Loại thể thao phù hợp: Đi xe đạp / Xe đạp / Xe đạp thể thao - Chăm sóc dễ dàng: Giặt cùng màu. Giặt máy và sấy',
            795400, 795400, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mr4ouyilgcg200', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mr4ouyilgcg200"]'::jsonb,
            'https://shopee.vn/product/34156662/22162165434', 'SHOPEE', 'Gửi tặng phong cách tinh tế cùng lời chúc may mắn, tự tin và tràn ngập niềm vui trong cuộc sống.',
            4.9, 194, 54, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '22162165434');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '22162165434');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22162165434' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22162165434' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22162165434' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22162165434' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22162165434' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22162165434' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22162165434' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22162165434' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22162165434' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22162165434' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22162165434' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '51801417571', 'Máy đánh tạo bọt cafe cà phê  Seka-SK788- tích điện', 'may-anh-tao-bot-cafe-ca-phe-seka-sk788-tich-ien-51801417571', 'MÁY ĐÁNH TRỨNG TẠO BỌT CAFE MINI SEKA 🍞 🧀 🍮 👉 NHỎ NHỎ XINH XINH MÀ CÓ VÕ Có thể làm kem tươi, đánh trứng, đánh cafe , pha đồ uống... siêu tiện lợi. Việc pha cafe sẽ trở nên vô cùng đơn giản tiết kiệm thời gian. Sở hữu ngay em nó nhé các tín đồ café, làm bánh. - Thương hiệu: SEKA - Model: SK788 - Côn',
            199000, 199000, 'https://cf.shopee.vn/file/vn-11134207-820l4-mh24cn71wxsd32', '["https://cf.shopee.vn/file/vn-11134207-820l4-mh24cn71wxsd32"]'::jsonb,
            'https://shopee.vn/product/121185731/51801417571', 'SHOPEE', 'Món quà dưỡng sinh tinh tế mang lại phút giây thư giãn nhẹ nhàng và nguồn năng lượng an lành.',
            4.9, 81, 91, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '51801417571');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '51801417571');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51801417571' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '51801417571' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '51801417571' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '51801417571' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '24622064689', 'Lắc tay nữ bạc thật 100% lắc cứng hồ điệp nặng đẹp mẫu đang hót', 'lac-tay-nu-bac-that-100-lac-cung-ho-iep-nang-ep-mau-ang-hot-24622064689', 'Shop: Bạc kim yến Lâm link shopee : https://shopee.vn/vanthanhcntt04 CHÁT NGAY VỚI SHOP ĐỂ NHẬN ĐƯỢC NHIỀU ƯU ĐÃI 📌Tuyển S ỉ, C T V toàn quốc. ❤ Không vốn. ❤ Không ship hàng. ❤ Không ràng buộc. SHOP CAM KẾT Chất liệu : ☑️ bạc chuẩn tuổi 925,bạc ta ☑️ hàng giống hình 100% ☑️ Có đủ size to nhỏ Chế độ',
            2750000, 3618421, 'https://cf.shopee.vn/file/vn-11134207-7r98o-ltlv5d3xsgsq4b', '["https://cf.shopee.vn/file/vn-11134207-7r98o-ltlv5d3xsgsq4b"]'::jsonb,
            'https://shopee.vn/product/37893728/24622064689', 'SHOPEE', 'Trao gửi yêu thương thuần khiết qua thiết kế tinh xảo, mong niềm vui luôn nở rộ trên môi bạn.',
            4.95, 199, 109, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '24622064689');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '24622064689');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24622064689' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24622064689' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24622064689' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24622064689' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24622064689' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24622064689' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24622064689' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24622064689' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '24622064689' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '24622064689' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '4768441499', '(Hà Nam)Vitamin Bú / Bầu của Pregnacare Anh', 'ha-namvitamin-bu-bau-cua-pregnacare-anh-4768441499', 'Mẹ đang tìm sản phẩm bổ sung dinh dưỡng vừa tiện dùng vừa dễ lựa chọn? (Hà Nam)Vitamin Bú / Bầu của Pregnacare Anh có những điểm đáng chú ý: dạng dùng và thành phần khác nhau theo từng phiên bản, phù hợp nhu cầu bổ sung cụ thể. THÔNG SỐ SẢN PHẨM - Tên sản phẩm: (Hà Nam)Vitamin Bú / Bầu của Pregnacar',
            535000, 535000, 'https://cf.shopee.vn/file/vn-11134207-7ra0g-madm46xzsrep24', '["https://cf.shopee.vn/file/vn-11134207-7ra0g-madm46xzsrep24"]'::jsonb,
            'https://shopee.vn/product/61693326/4768441499', 'SHOPEE', 'Món quà ấm áp đồng hành cùng mẹ và bé, chúc hai mẹ con luôn khỏe mạnh, bình an từng ngày.',
            4.9, 259, 119, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '4768441499');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '4768441499');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4768441499' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4768441499' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4768441499' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4768441499' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4768441499' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4768441499' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '4768441499' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '4768441499' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '4768441499' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '7309089584', 'COMBO HẠT DINH DƯỠNG KHÁCH', 'combo-hat-dinh-duong-khach-7309089584', 'Hạt dinh dưỡng nhập mới khi đến tay khách hàng Ngày sản xuất ghi trên bao bì Hạn dùng: 6 tháng bảo quản nơi khô thoáng',
            2350000, 2350000, 'https://cf.shopee.vn/file/f38651c42f5fe213ca2c8761904d2f41', '["https://cf.shopee.vn/file/f38651c42f5fe213ca2c8761904d2f41"]'::jsonb,
            'https://shopee.vn/product/74151382/7309089584', 'SHOPEE', 'Món quà chăm sóc dịu dàng giúp nàng thêm rạng rỡ, tự tin và tỏa sáng trong mọi khoảnh khắc.',
            4.9, 94, 104, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '7309089584');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '7309089584');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7309089584' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7309089584' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7309089584' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7309089584' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7309089584' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7309089584' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7309089584' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7309089584' AND t.slug = 'do-an-vat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '7309089584' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '7309089584' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '7309089584' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '12134707865', 'Quần Tây Ống Suông Lưng Cao Nữ FMSTYLE Shop - Tuyết Mưa Cao Cấp, Tôn Dáng Chuẩn Công Sở  26041334', 'quan-tay-ong-suong-lung-cao-nu-fmstyle-shop-tuyet-mua-cao-cap-ton-dang-chuan-cong-so-26041334-12134707865', 'QUẦN TÂY NỮ ỐNG SUÔNG FMSTYLE SHOP – Cạp cao tôn dáng, hack chiều cao – Thời trang công sở thanh lịch Tôn dáng hoàn hảo, phối đẹp mọi outfit với quần tây nữ FM Style – lựa chọn hàng đầu cho nàng công sở hiện đại yêu thích phong cách thanh lịch và tinh tế. Form quần ống suông giúp đôi chân trông dài',
            229000, 331884, 'https://cf.shopee.vn/file/vn-11134207-820l4-mjsacp6ore2o58', '["https://cf.shopee.vn/file/vn-11134207-820l4-mjsacp6ore2o58"]'::jsonb,
            'https://shopee.vn/product/239437726/12134707865', 'SHOPEE', 'Người bạn đồng hành tinh tế mỗi ngày làm việc, chúc bạn luôn vững bước và thành công rạng rỡ.',
            4.95, 125, 85, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '12134707865');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '12134707865');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12134707865' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12134707865' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12134707865' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12134707865' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12134707865' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12134707865' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12134707865' AND t.slug = 'do-cong-so'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12134707865' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12134707865' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12134707865' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12134707865' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12134707865' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '51511155994', 'Túi Da Đan Kèm Túi Rút Vải bên trong size 27cm', 'tui-da-an-kem-tui-rut-vai-ben-trong-size-27cm-51511155994', 'Sale tận 80%%% Ôi rời em kết bé này lâu rồi mà toàn 5-6xx hông à. Nay em săn đc Deal ngon bổ rẻ đúng thứ em cần trong hè này 😻😻 Màu nào cũng chớt quớt vì đẹppp ạ!',
            300000, 322581, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mpxos0wmufij84', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mpxos0wmufij84"]'::jsonb,
            'https://shopee.vn/product/10443798/51511155994', 'SHOPEE', 'Trao gửi nét đẹp thanh lịch vượt thời gian, chúc người nhận luôn tự tin tỏa sáng và gặt hái thành công.',
            4.9, 254, 114, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '51511155994');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '51511155994');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'do-da'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '51511155994' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '51511155994' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '51511155994' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '51511155994' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '23406558086', 'Lọ chữa lành Healing Love quà tặng cho cặp đôi - 50 lời nhắn nhủ hàn gắn tình cảm, ấm áp yêu thương', 'lo-chua-lanh-healing-love-qua-tang-cho-cap-oi-50-loi-nhan-nhu-han-gan-tinh-cam-am-ap-yeu-thuong-23406558086', 'THÔNG TIN SẢN PHẨM - Tên: Lọ chữa lành Healing Love - Gửi gắm 50 lời nhắn nhủ hàn gắn tình cảm ấm áp yêu thương - Kích thước hộp: 11 x 6 x 6 cm - Khối lượng: 100g - Chất liệu: Lọ thủy tinh kèm viên nhựa - Thành phần: + 01 lọ thủy tinh, dung tích 100ml + 01 giấy "hướng dẫn sử dụng" + 50 viên con nhộn',
            200000, 200000, 'https://cf.shopee.vn/file/sg-11134201-22110-sme3fp39h6jvdd', '["https://cf.shopee.vn/file/sg-11134201-22110-sme3fp39h6jvdd"]'::jsonb,
            'https://shopee.vn/product/182312178/23406558086', 'SHOPEE', 'Trao gửi lời chúc tân gia bình an, thịnh vượng qua món đồ gia dụng hữu ích và trang nhã mỗi ngày.',
            5.0, 96, 106, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '23406558086');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '23406558086');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '23406558086' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23406558086' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23406558086' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '23406558086' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '17636745053', 'Váy bầu công sở sơ mi đẹp Aidenshop Đầm bầu thời trang xinh mùa hè cao cấp', 'vay-bau-cong-so-so-mi-ep-aidenshop-am-bau-thoi-trang-xinh-mua-he-cao-cap-17636745053', 'Aidenshop là thương hiệu may mặc VÁY BẦU thiết kế được các mom yêu thích bởi mẫu mã đẹp, hợp thời trang, giá hợp lý, phù hợp với túi tiền của mọi người. Dù là các mẹ bầu yêu thích sự đơn giản, tinh tế, hay những mẹ bầu điệu đà thích sang chảnh, dự tiệc, cũng đều dễ dàng tìm thấy cho mình một mẫu ĐẦM',
            300000, 300000, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lvmn133jknj1aa', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lvmn133jknj1aa"]'::jsonb,
            'https://shopee.vn/product/14346466/17636745053', 'SHOPEE', 'Món quà ấm áp đồng hành cùng mẹ và bé, chúc hai mẹ con luôn khỏe mạnh, bình an từng ngày.',
            4.95, 63, 73, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '17636745053');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '17636745053');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17636745053' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17636745053' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17636745053' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17636745053' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17636745053' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17636745053' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '17636745053' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '17636745053' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '17636745053' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '22135030246', 'Nước hoa mùa hè tươi mát cho nữ gợi cảm tinh khôi gu jasmine', 'nuoc-hoa-mua-he-tuoi-mat-cho-nu-goi-cam-tinh-khoi-gu-jasmine-22135030246', 'Mùi hương hoa nhài . quýt hồng chủ đạo Một mùi hương tươi tắn, tinh khôi tươi mát và đầy gợi cảm Hoa nhài và dành dành thuộc top nhóm hoa trắng nên được nhiều chị em yêu thích Mẫu nước hoa phù hợp xài hè tươi mát',
            400000, 400000, 'https://cf.shopee.vn/file/vn-11134207-7ras8-mdh6tf6hr2un19', '["https://cf.shopee.vn/file/vn-11134207-7ras8-mdh6tf6hr2un19"]'::jsonb,
            'https://shopee.vn/product/44538820/22135030246', 'SHOPEE', 'Trao gửi hương sắc ngọt ngào thay lời quan tâm chân thành đến người phụ nữ bạn luôn trân quý.',
            4.95, 256, 66, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '22135030246');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '22135030246');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22135030246' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22135030246' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22135030246' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22135030246' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22135030246' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22135030246' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22135030246' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '22135030246' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22135030246' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '22135030246' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '29407440049', 'Lắc tay nữ bạc lắc phụ kiện mix charm bạc mới cao cấp', 'lac-tay-nu-bac-lac-phu-kien-mix-charm-bac-moi-cao-cap-29407440049', 'Shop: Bạc kim yến Lâm CHÁT NGAY VỚI SHOP ĐỂ NHẬN ĐƯỢC NHIỀU ƯU ĐÃI 📌Tuyển S..ỉ, C..T..V toàn quốc. ❤ Không vốn. ❤ Không ship hàng. ❤ Không ràng buộc. SHOP CAM KẾT Chất liệu : ☑️ bạc chuẩn tuổi 925,bạc ta ☑️ hàng giống hình 100% ☑️ Có đủ size to nhỏ Chế độ bảo hành : ☑️ Hàng mới sáng bóng ☑️ Mua bán',
            2650000, 2977528, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lypyz308ibhdab', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lypyz308ibhdab"]'::jsonb,
            'https://shopee.vn/product/37893728/29407440049', 'SHOPEE', 'Trao gửi yêu thương thuần khiết qua thiết kế tinh xảo, mong niềm vui luôn nở rộ trên môi bạn.',
            4.95, 59, 69, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '29407440049');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '29407440049');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29407440049' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29407440049' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29407440049' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29407440049' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29407440049' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29407440049' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29407440049' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29407440049' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '29407440049' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29407440049' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '29407440049' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '6444569726', 'Giày Đi Can Đạp Xe Thể Thao Road SIDEBIKE SD-019 – 2 Khóa Vặn', 'giay-i-can-ap-xe-the-thao-road-sidebike-sd-019-2-khoa-van-6444569726', 'Giày can đi xe đạp thể thao Road SIDEBIKE SD-019 - 2 Khóa Vặn (GIÀY ĐI CAN) - Nhãn hiệu: SIDEBIKE - Model: SD-019 - Vật Liệu trên: PU Da xi bóng - Chất Liệu đế: Composite với các lổ thoáng khí - Lớp lót là nỉ cực êm chân - Phù hợp với: Đi xe đạp - Kích thước: 39 / 40 / 41 / 42 / 43 + EU39 (chiều dài',
            2313200, 2313200, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mkkxkn65j2f9c9', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mkkxkn65j2f9c9"]'::jsonb,
            'https://shopee.vn/product/34156662/6444569726', 'SHOPEE', 'Gửi tặng phong cách tinh tế cùng lời chúc may mắn, tự tin và tràn ngập niềm vui trong cuộc sống.',
            4.9, 236, 46, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '6444569726');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '6444569726');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '6444569726' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '6444569726' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '6444569726' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '1826382001', 'Bộ 4 tàu sắt thomas kết dính bằng nam châm (ảnh thật)', 'bo-4-tau-sat-thomas-ket-dinh-bang-nam-cham-anh-that-1826382001', 'Chất liệu: an toàn, không độc hai CÔNG DỤNG - Rèn luyện sự khéo léo, tỉ mỉ: Trong suốt quá trình mày mò lắp ráp, bé sẽ tập tính kiên trì, nhẫn nại. - Kích thích tư duy sáng tạo: giúp bé luyện trí nhớ, tăng khả năng tư duy và phát triển trí não. - Trò chơi giao lưu, kết bạn: Bé không chỉ chơi trò chơ',
            110000, 110000, 'https://cf.shopee.vn/file/42764ab2425da9129a3718a2423c39a0', '["https://cf.shopee.vn/file/42764ab2425da9129a3718a2423c39a0"]'::jsonb,
            'https://shopee.vn/product/89965307/1826382001', 'SHOPEE', 'Gửi trao vẻ đẹp thanh lịch cùng lời chúc bình an, hạnh phúc luôn đồng hành bên người thương yêu.',
            4.9, 11, 21, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '1826382001');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '1826382001');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1826382001' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1826382001' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1826382001' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1826382001' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1826382001' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1826382001' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1826382001' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '1826382001' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1826382001' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '1826382001' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '57753199916', '(Nhùn nhùn)Men vi sinh Life Space Shape B420 Probiotic, Adult Broad Spectrum, Baby, Double Strength, 60+Years & Children', 'nhun-nhunmen-vi-sinh-life-space-shape-b420-probiotic-adult-broad-spectrum-baby-double-strength-60years-children-57753199916', 'Men vi sinh Life Space Shape B420 Probiotic, Adult Broad Spectrum, Baby, Double Strength, 60+Years & Children là lựa chọn đáng cân nhắc khi mẹ tìm sản phẩm bổ sung dinh dưỡng cho bé. Dạng dùng và thành phần khác nhau theo từng phiên bản, phù hợp nhu cầu bổ sung cụ thể. THÔNG SỐ SẢN PHẨM - Tên sản ph',
            799000, 799000, 'https://cf.shopee.vn/file/vn-11134207-820l4-miclg8hiaa6ga4', '["https://cf.shopee.vn/file/vn-11134207-820l4-miclg8hiaa6ga4"]'::jsonb,
            'https://shopee.vn/product/61693326/57753199916', 'SHOPEE', 'Món quà thay lời quan tâm chân thành, chúc người thân yêu luôn dồi dào sức khỏe và thư thái.',
            4.9, 176, 36, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '57753199916');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '57753199916');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57753199916' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57753199916' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57753199916' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57753199916' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57753199916' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57753199916' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57753199916' AND t.slug = 'cham-soc-suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '57753199916' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57753199916' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '57753199916' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '10029106832', '1 hộp rau câu giòn (agar) hoàng yến hải phòng', '1-hop-rau-cau-gion-agar-hoang-yen-hai-phong-10029106832', 'Sản xuất tại công ty Hoàng Yến Hải Phòng Công dụng: Nguyên liệu hoàn hảo để chế biến món thạch rau câu, và các món thạch khác. Nếu muốn nấu thạch rau câu không bị ra nước thì việc sử dụng rau câu giòn hoàng yến là điều cần thiết, giúp món thạch rau câu của bạn trở nên hoàn hảo hơn Số lượng 1 hộp rau',
            200000, 200000, 'https://cf.shopee.vn/file/5f1d3ca6edf692d6ed2c76e2583653d1', '["https://cf.shopee.vn/file/5f1d3ca6edf692d6ed2c76e2583653d1"]'::jsonb,
            'https://shopee.vn/product/45267870/10029106832', 'SHOPEE', 'Hương trà thảo mộc thanh khiết thay lời chúc sức khỏe dồi dào, tâm hồn thư thái và bình an.',
            4.9, 92, 52, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '10029106832');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '10029106832');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'do-an-vat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '10029106832' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '10029106832' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '10029106832' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '10029106832' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '44655736819', 'Váy Đầm Nữ Chữ A FMSTYLE Cổ Bẻ Khóa Kép Kèm Nịt - Đầm Maxi Dáng Xòe Công Sở Thanh Lịch 26010960', 'vay-am-nu-chu-a-fmstyle-co-be-khoa-kep-kem-nit-am-maxi-dang-xoe-cong-so-thanh-lich-26010960-44655736819', 'Váy Đầm Nữ Chữ A FMSTYLE Cổ Bẻ là lựa chọn tinh tế cho những cô nàng yêu thích phong cách tối giản nhưng vẫn sang trọng, giúp tôn vinh trọn vẹn nét nữ tính. Với thiết kế khóa kéo kép hiện đại cùng phụ kiện nịt lưng đi kèm, chiếc đầm này mang đến khả năng "hack dáng" tuyệt vời, giúp vòng eo trông tho',
            409000, 464773, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mtrhbs4ri8si70', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mtrhbs4ri8si70"]'::jsonb,
            'https://shopee.vn/product/239437726/44655736819', 'SHOPEE', 'Gửi trao sự chỉn chu và lời chúc công việc thuận lợi, gặt hái thật nhiều thành tựu đáng tự hào.',
            4.9, 79, 39, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '44655736819');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '44655736819');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'do-cong-so'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '44655736819' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '44655736819' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '44655736819' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '44655736819' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '46265130049', 'CHSK - Túi Kẹp Nách Charm Ngựa Dáng Thuyền Da togo cực xinh', 'chsk-tui-kep-nach-charm-ngua-dang-thuyen-da-togo-cuc-xinh-46265130049', '‼️ CHSK kẹp nách ngựa hot trend BST mời ce lên đơn 🥰 Dáng này hottt lắm ạ ce ko nên bỏ lỡ em nó , mix đồ siêu sang luôn ý 🥰🥰 Da togo xịn sò , tặng kèm charm ngựa cưng xỉu 😋',
            379000, 379000, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mr9jeakmr09297', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mr9jeakmr09297"]'::jsonb,
            'https://shopee.vn/product/10443798/46265130049', 'SHOPEE', 'Món quà tinh tế khẳng định phong thái lịch lãm, gửi gắm sự trân trọng và lời chúc may mắn đến bạn.',
            4.9, 59, 69, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '46265130049');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '46265130049');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'sep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'ky-hop-dong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'doi-tac'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'do-da'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '46265130049' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '46265130049' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '46265130049' AND m.slug = 'thang-tien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '46265130049' AND m.slug = 'biet-on'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '58152688739', 'Nồi hầm chậm Seka,chưng yến , nấu cháo-GT68- 1 lít', 'noi-ham-cham-sekachung-yen-nau-chao-gt68-1-lit-58152688739', '💥 Khám phá dòng sản phẩm mới của thương hiệu SEKA cả nhà ơi 🌺 Nồi nấu cháo chậm SEKA GT68 ( loại 1L) 🌿 Thông tin sản phẩm: - Model: GT68 - Nguồn điện 220V/50HZ - Dung tích: 1 thố lớn 1 lít - Công suất 200W - Chất liệu: nhựa, ruột sứ - Chức năng: chưng yến, nấu canh, hấp cách thủy, nấu cháo, nấu chè…',
            350000, 350000, 'https://cf.shopee.vn/file/vn-11134207-820l4-mhxdnpy4adqdeb', '["https://cf.shopee.vn/file/vn-11134207-820l4-mhxdnpy4adqdeb"]'::jsonb,
            'https://shopee.vn/product/121185731/58152688739', 'SHOPEE', 'Chúc tổ ấm của bạn luôn rộn ràng niềm vui, ấm áp yêu thương và đủ đầy trong từng khoảnh khắc.',
            4.9, 249, 59, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '58152688739');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '58152688739');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'bo'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'tra-thao-moc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'do-gia-dung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'tan-gia'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '58152688739' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '58152688739' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '58152688739' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '58152688739' AND m.slug = 'binh-an'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '12081889165', 'Đầm bầu công sở đẹp cao cấp Aidenshop Váy bầu thiết kế mùa hè', 'am-bau-cong-so-ep-cao-cap-aidenshop-vay-bau-thiet-ke-mua-he-12081889165', 'Aidenshop là thương hiệu may mặc VÁY BẦU thiết kế được các mom yêu thích bởi mẫu mã đẹp, hợp thời trang, giá hợp lý, phù hợp với túi tiền của mọi người. Dù là các mẹ bầu yêu thích sự đơn giản, tinh tế, hay những mẹ bầu điệu đà thích sang chảnh, dự tiệc, cũng đều dễ dàng tìm thấy cho mình một mẫu ĐẦM',
            350000, 350000, 'https://cf.shopee.vn/file/596a6ec074fd7f03bcb7197b47b8b00f', '["https://cf.shopee.vn/file/596a6ec074fd7f03bcb7197b47b8b00f"]'::jsonb,
            'https://shopee.vn/product/14346466/12081889165', 'SHOPEE', 'Gửi tặng mẹ bầu sự nâng niu dịu dàng để mỗi ngày thai kỳ đều tràn ngập niềm vui và hạnh phúc.',
            4.95, 175, 85, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '12081889165');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '12081889165');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12081889165' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12081889165' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12081889165' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12081889165' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12081889165' AND t.slug = 'me-va-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12081889165' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '12081889165' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12081889165' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '12081889165' AND m.slug = 'suc-khoe'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '18593909031', 'Hộp quà nước hoa tặng lễ', 'hop-qua-nuoc-hoa-tang-le-18593909031', 'Hộp quà tặng tinh dầu nước hoa kèm phụ kiện, được thiết kế tỉ mỉ, với những tông màu hiện đại và sang trọng. Bên trong hộp quà sẽ được trang trí hoa kèm giấy rơm và mẫu nước hoa tùy chọn. Cụ thể: + 1 mẫu tinh dầu nước hoa (Goodgirl / Sexy Girl) + 1 hộp quà kèm hoa phụ kiện + 1 thiệp mừng + 1 móc khó',
            199000, 199000, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lmk37jgj6uhrd3', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lmk37jgj6uhrd3"]'::jsonb,
            'https://shopee.vn/product/44538820/18593909031', 'SHOPEE', 'Chúc bạn luôn giữ mãi nét thanh xuân rạng ngời, làn da mịn màng và nụ cười tươi tắn nhất.',
            5.0, 41, 51, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '18593909031');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '18593909031');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = 'my-pham'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '18593909031' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '18593909031' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '18593909031' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '45418557537', 'Hộp quà tặng cao cấp quà tặng khăn lụa sang trọng ý nghĩa tặng Mẹ tặng bạn gái nhân dịp lễ 20/10 8/3 14/2', 'hop-qua-tang-cao-cap-qua-tang-khan-lua-sang-trong-y-nghia-tang-me-tang-ban-gai-nhan-dip-le-2010-83-142-45418557537', 'Hộp quà tặng cao cấp quà tặng khăn lụa sang trọng ý nghĩa tặng Mẹ tặng bạn gái nhân dịp lễ 20/10 8/3 14/2 Nên chọn món quà nào để vừa ý nghĩa lại thiết thực cho mẹ, bà, cô giáo, bạn bè, người thương, đồng nghiệp nhân các dịp đặc biệt? Đây là một vấn đề làm nhiều bạn đau đầu tìm hiểu, nhất là vào các',
            250000, 403226, 'https://cf.shopee.vn/file/vn-11134207-81ztc-mtolqt4wxpmq65', '["https://cf.shopee.vn/file/vn-11134207-81ztc-mtolqt4wxpmq65"]'::jsonb,
            'https://shopee.vn/product/199282415/45418557537', 'SHOPEE', 'Gửi tặng điểm nhấn thời trang tinh tế, chúc bạn luôn tự tin, rạng rỡ và tỏa sáng theo cách riêng.',
            5.0, 47, 57, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '45418557537');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '45418557537');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = 'dong-nghiep'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = 'thu-cong'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = 'phu-kien'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '45418557537' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '45418557537' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '45418557537' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '24558292763', 'Set Quà Cao Cấp Tặng Mẹ Tặng Bạn Gái Quà Tặng Dịp Lễ Tết Sinh Nhật Valentine 8/3 20/10 LT03', 'set-qua-cao-cap-tang-me-tang-ban-gai-qua-tang-dip-le-tet-sinh-nhat-valentine-83-2010-lt03-24558292763', 'Set Quà Cao Cấp Tặng Mẹ Tặng Bạn Gái Quà Tặng Dịp Lễ Tết Sinh Nhật Valentine 8/3 20/10 LT03 Nên chọn món quà nào để vừa ý nghĩa lại thiết thực cho mẹ, bà, cô giáo, bạn bè, người thương, đồng nghiệp nhân các dịp đặc biệt? Đây là một vấn đề làm nhiều bạn đau đầu tìm hiểu, nhất là vào các dịp như ngày',
            150000, 176471, 'https://cf.shopee.vn/file/vn-11134207-7r98o-lynbo7dqtcip23', '["https://cf.shopee.vn/file/vn-11134207-7r98o-lynbo7dqtcip23"]'::jsonb,
            'https://shopee.vn/product/199282415/24558292763', 'SHOPEE', 'Trang phục xinh xắn thay lời quan tâm dịu dàng, mong bạn luôn cảm thấy thoải mái và rạng ngời nhất.',
            5.0, 23, 83, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '24558292763');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '24558292763');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24558292763' AND t.slug = 'giang-sinh'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24558292763' AND t.slug = 'tet'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24558292763' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24558292763' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24558292763' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24558292763' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24558292763' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24558292763' AND t.slug = 'thoi-trang'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '24558292763' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '24558292763' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '24558292763' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
INSERT INTO product (
            sku, name, slug, description, price, original_price,
            thumbnail_url, images, affiliate_url, merchant_source,
            custom_meaning_text, rating, review_count, click_count, status
        ) VALUES (
            '26633905616', 'Dây chuyền mặt lá cờ bạc ta và lắc tay', 'day-chuyen-mat-la-co-bac-ta-va-lac-tay-26633905616', 'Shop: Bạc kim yến Lâm CHÁT NGAY VỚI SHOP ĐỂ NHẬN ĐƯỢC NHIỀU ƯU ĐÃI 📌Tuyển S..ỉ, C..T..V toàn quốc. ❤ Không vốn. ❤ Không ship hàng. ❤ Không ràng buộc. SHOP CAM KẾT Chất liệu : ☑️ bạc chuẩn tuổi 925,bạc ta ☑️ hàng giống hình 100% ☑️ Có đủ size to nhỏ Chế độ bảo hành : ☑️ Hàng mới sáng bóng ☑️ Mua bán',
            385000, 418478, 'https://cf.shopee.vn/file/vn-11134207-7ra0g-m8plw6w5nwp099', '["https://cf.shopee.vn/file/vn-11134207-7ra0g-m8plw6w5nwp099"]'::jsonb,
            'https://shopee.vn/product/37893728/26633905616', 'SHOPEE', 'Gửi trao vẻ đẹp thanh lịch cùng lời chúc bình an, hạnh phúc luôn đồng hành bên người thương yêu.',
            4.95, 126, 36, 'ACTIVE'
        )
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name,
            slug = EXCLUDED.slug,
            description = EXCLUDED.description,
            price = EXCLUDED.price,
            original_price = EXCLUDED.original_price,
            thumbnail_url = EXCLUDED.thumbnail_url,
            images = EXCLUDED.images,
            affiliate_url = EXCLUDED.affiliate_url,
            custom_meaning_text = EXCLUDED.custom_meaning_text,
            rating = EXCLUDED.rating,
            status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END,
            deleted_at = product.deleted_at;
DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '26633905616');
DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '26633905616');
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26633905616' AND t.slug = 'nguoi-yeu'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26633905616' AND t.slug = '20-10'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26633905616' AND t.slug = 'ban-be'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26633905616' AND t.slug = 'me'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26633905616' AND t.slug = '8-3'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26633905616' AND t.slug = 'ky-niem'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26633905616' AND t.slug = 'trang-suc'
            ON CONFLICT DO NOTHING;
INSERT INTO product_tag (product_id, tag_id)
            SELECT p.id, t.id FROM product p, tag t
            WHERE p.sku = '26633905616' AND t.slug = 'sinh-nhat'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '26633905616' AND m.slug = 'chuc-mung'
            ON CONFLICT DO NOTHING;
INSERT INTO product_meaning (product_id, meaning_id)
            SELECT p.id, m.id FROM product p, gift_meaning m
            WHERE p.sku = '26633905616' AND m.slug = 'yeu-thuong'
            ON CONFLICT DO NOTHING;
-- Dọn các SP Shopee seed cũ ngoài bộ 110 SKU tuyển chọn (giữ nguyên SP do Admin tạo thủ công)
DELETE FROM product WHERE merchant_source = 'SHOPEE' AND sku ~ '^[0-9]{8,15}$' AND sku NOT IN ('57669103624', '44022755984', '2176965825', '724872168', '41900708696', '23362386523', '15953601883', '25574166322', '1681682269', '13691284368', '14603518573', '43827357745', '6678300418', '29502485971', '25124403073', '1248721659', '17396749874', '9475159628', '9165749458', '7270770573', '1157201177', '15429198788', '23576527325', '9025384479', '48807973725', '29465296574', '26518864004', '23045067621', '41732292038', '727940947', '14264339629', '23767706043', '8496020132', '42322749642', '12235191496', '43522826727', '41329467527', '4488616254', '56407486976', '48257507296', '5636922579', '27821879432', '29665487980', '25774352409', '29003329885', '2309712848', '24884423958', '23338507968', '56765413198', '41458449807', '25716290848', '12313475619', '1555613121', '48201547316', '1574499663', '42532295417', '57571167387', '22924662285', '17923556205', '19965326112', '316255173', '42825310680', '25658570586', '23783840014', '1818473215', '49869564431', '47701349652', '7727620926', '8564657217', '13291286424', '49607335444', '26437045434', '56320960860', '17109345961', '53914230337', '44863987747', '10977198547', '22520769466', '9416681721', '13759654924', '41961583756', '51163392110', '57259232063', '40279663429', '50362797389', '28013942207', '26705026047', '22162165434', '51801417571', '24622064689', '4768441499', '7309089584', '12134707865', '51511155994', '23406558086', '17636745053', '22135030246', '29407440049', '6444569726', '1826382001', '57753199916', '10029106832', '44655736819', '46265130049', '58152688739', '12081889165', '18593909031', '45418557537', '24558292763', '26633905616');
COMMIT;
