"""TWSEDataCenter server.py 可併入的標的排行路由片段。
貼到 warrants_rankings 之後、warrants_returns 之前。
依賴 server.py 既有的 DatabaseManager、_WARRANT_NAME_EQ_M、_RANK_*、_warrant_row_* 等。
"""

@app.route('/api/warrants/underlying-rankings', methods=['GET', 'POST'])
def warrants_underlying_rankings():
    """標的排行：以當日完整權證成交加總（非僅權證排行前 N 檔），回傳前 100 名標的。"""
    try:
        body = request.get_json(silent=True) or {}

        def pick(*keys, default=''):
            for k in keys:
                if k in body and body.get(k) not in (None, ''):
                    return body.get(k)
                if request.args.get(k) not in (None, ''):
                    return request.args.get(k)
            return default

        metric_raw = str(pick('metric', default='turnover') or 'turnover').strip().lower()
        metric = 'volume' if metric_raw == 'volume' else 'turnover'
        market = str(pick('market', default='both') or 'both').strip().lower()
        raw = str(pick('wtype', 'warrantType', 'warrant_type', default='') or '').strip().lower()
        if raw in ('認購', 'call', 'c'):
            wtype = '認購'
        elif raw in ('認售', 'put', 'p'):
            wtype = '認售'
        else:
            wtype = ''
        try:
            limit = int(pick('limit', default=100) or 100)
        except Exception:
            limit = 100
        limit = max(1, min(100, limit))
        date_str = str(pick('date', default='') or '').strip() or None

        db_manager = DatabaseManager.from_request_args(request.args)
        if not db_manager.connect():
            return jsonify({'success': False, 'error': '資料庫連接失敗'}), 500

        try:
            cur = db_manager.connection.cursor()
            if not date_str:
                if market == 'tpex':
                    cur.execute('SELECT MAX(trade_date) AS d FROM tpex_warrant_daily_quotes')
                elif market in {'both', 'all'}:
                    cur.execute(
                        """
                        SELECT MAX(trade_date) AS d FROM (
                            SELECT trade_date FROM tw_warrant_trade
                            UNION ALL
                            SELECT trade_date FROM tpex_warrant_daily_quotes
                        ) t
                        """
                    )
                else:
                    cur.execute('SELECT MAX(trade_date) AS d FROM tw_warrant_trade')
                date_str = _warrant_row_date((cur.fetchone() or {}).get('d'))
                if not date_str:
                    return jsonify({
                        'success': True,
                        'date': None,
                        'metric': metric,
                        'market': market,
                        'type': wtype or None,
                        'kind': 'put' if wtype == '認售' else ('call' if wtype == '認購' else 'all'),
                        'rows': [],
                    })

            if wtype:
                tw_join = (
                    'INNER JOIN tw_warrant_master m ON m.warrant_code = t.warrant_code '
                    f'AND m.warrant_type = %s AND {_WARRANT_NAME_EQ_M}'
                )
                tpex_join = (
                    'INNER JOIN tpex_warrant_master m ON m.warrant_code = t.warrant_code '
                    f'AND m.warrant_type = %s AND {_WARRANT_NAME_EQ_M}'
                )
            else:
                tw_join = (
                    f'LEFT JOIN tw_warrant_master m ON m.warrant_code = t.warrant_code AND {_WARRANT_NAME_EQ_M}'
                )
                tpex_join = (
                    f'LEFT JOIN tpex_warrant_master m ON m.warrant_code = t.warrant_code AND {_WARRANT_NAME_EQ_M}'
                )

            def lots_sql(turnover_expr: str, volume_expr: str, close_expr: str = 't.close_price') -> str:
                return f"""
                    CASE
                      WHEN {close_expr} IS NOT NULL AND {close_expr} > 0
                           AND {turnover_expr} IS NOT NULL AND {turnover_expr} > 0
                           AND ABS({turnover_expr} - ({volume_expr})::numeric * {close_expr})
                               + ({turnover_expr} * 0.02)
                             < ABS({turnover_expr} - ({volume_expr})::numeric * {close_expr} * 1000)
                      THEN ROUND(({volume_expr})::numeric / 1000.0)
                      ELSE COALESCE(({volume_expr})::numeric, 0)
                    END
                """

            tw_lots = lots_sql('t.turnover', 't.volume')
            tpex_lots = lots_sql('t.trade_value', 't.trade_volume')
            type_sql = _RANK_TYPE_SQL

            tw_select = f"""
                    SELECT
                        NULLIF(BTRIM(COALESCE(m.underlying_code, mx.underlying_code)), '') AS underlying_code,
                        COALESCE(m.underlying_name, mx.underlying_name) AS underlying_name,
                        {type_sql} AS warrant_type,
                        COALESCE(t.turnover, 0)::numeric AS turnover,
                        ({tw_lots})::numeric AS volume_lots,
                        t.warrant_code,
                        t.warrant_name,
                        t.close_price,
                        'TWSE'::text AS market
                    FROM tw_warrant_trade t
                    {tw_join}
                    {_RANK_XJOIN_TPEX}
                    WHERE t.trade_date = %s::date
                      AND NULLIF(BTRIM(COALESCE(m.underlying_code, mx.underlying_code)), '') IS NOT NULL
            """
            tpex_select = f"""
                    SELECT
                        NULLIF(BTRIM(COALESCE(t.underlying_code, m.underlying_code, mx.underlying_code)), '') AS underlying_code,
                        COALESCE(t.underlying_name, m.underlying_name, mx.underlying_name) AS underlying_name,
                        {type_sql} AS warrant_type,
                        COALESCE(t.trade_value, 0)::numeric AS turnover,
                        ({tpex_lots})::numeric AS volume_lots,
                        t.warrant_code,
                        t.warrant_name,
                        t.close_price,
                        'TPEX'::text AS market
                    FROM tpex_warrant_daily_quotes t
                    {tpex_join}
                    {_RANK_XJOIN_TW}
                    WHERE t.trade_date = %s::date
                      AND NULLIF(BTRIM(COALESCE(t.underlying_code, m.underlying_code, mx.underlying_code)), '') IS NOT NULL
            """

            def build_params(active_date: str):
                if market == 'tpex':
                    p = []
                    if wtype:
                        p.append(wtype)
                    p.append(active_date)
                    return p, tpex_select
                if market in {'both', 'all'}:
                    p = []
                    if wtype:
                        p.append(wtype)
                    p.append(active_date)
                    if wtype:
                        p.append(wtype)
                    p.append(active_date)
                    return p, f'{tw_select} UNION ALL {tpex_select}'
                p = []
                if wtype:
                    p.append(wtype)
                p.append(active_date)
                return p, tw_select

            order_metric = 'total_turnover DESC NULLS LAST, total_volume_lots DESC NULLS LAST'
            if metric == 'volume':
                order_metric = 'total_volume_lots DESC NULLS LAST, total_turnover DESC NULLS LAST'

            def run_agg(active_date: str):
                params, union_sql = build_params(active_date)
                cur.execute(
                    f"""
                    WITH trades AS (
                        {union_sql}
                    ),
                    agg AS (
                        SELECT
                            underlying_code,
                            MAX(NULLIF(BTRIM(underlying_name), '')) AS underlying_name,
                            SUM(CASE WHEN warrant_type = '認購' THEN turnover ELSE 0 END) AS call_turnover,
                            SUM(CASE WHEN warrant_type = '認售' THEN turnover ELSE 0 END) AS put_turnover,
                            SUM(turnover) AS total_turnover,
                            SUM(CASE WHEN warrant_type = '認購' THEN volume_lots ELSE 0 END) AS call_volume_lots,
                            SUM(CASE WHEN warrant_type = '認售' THEN volume_lots ELSE 0 END) AS put_volume_lots,
                            SUM(volume_lots) AS total_volume_lots,
                            COUNT(*)::int AS warrant_count,
                            SUM(CASE WHEN warrant_type = '認購' THEN 1 ELSE 0 END)::int AS call_count,
                            SUM(CASE WHEN warrant_type = '認售' THEN 1 ELSE 0 END)::int AS put_count,
                            MODE() WITHIN GROUP (ORDER BY market) AS market
                        FROM trades
                        GROUP BY underlying_code
                    )
                    SELECT *
                    FROM agg
                    ORDER BY {order_metric}, underlying_code ASC
                    LIMIT %s
                    """,
                    [*params, limit],
                )
                return cur.fetchall() or []

            rows_raw = run_agg(date_str)
            if not rows_raw and date_str:
                if market == 'tpex':
                    cur.execute('SELECT MAX(trade_date) AS d FROM tpex_warrant_daily_quotes')
                elif market in {'both', 'all'}:
                    cur.execute(
                        """
                        SELECT MAX(trade_date) AS d FROM (
                            SELECT trade_date FROM tw_warrant_trade
                            UNION ALL
                            SELECT trade_date FROM tpex_warrant_daily_quotes
                        ) t
                        """
                    )
                else:
                    cur.execute('SELECT MAX(trade_date) AS d FROM tw_warrant_trade')
                fallback_date = _warrant_row_date((cur.fetchone() or {}).get('d'))
                if fallback_date and fallback_date != date_str:
                    date_str = fallback_date
                    rows_raw = run_agg(date_str)
        finally:
            db_manager.disconnect()

        rows = []
        for idx, row in enumerate(rows_raw):
            call_turnover = _warrant_row_num(row.get('call_turnover')) or 0
            put_turnover = _warrant_row_num(row.get('put_turnover')) or 0
            total_turnover = _warrant_row_num(row.get('total_turnover')) or 0
            call_lots = _warrant_row_num(row.get('call_volume_lots')) or 0
            put_lots = _warrant_row_num(row.get('put_volume_lots')) or 0
            total_lots = _warrant_row_num(row.get('total_volume_lots')) or 0
            call_ratio = (call_turnover / total_turnover) if total_turnover > 0 else None
            put_ratio = (put_turnover / total_turnover) if total_turnover > 0 else None
            rows.append({
                'rank': idx + 1,
                'market': row.get('market'),
                'trade_date': date_str,
                'underlying_code': row.get('underlying_code'),
                'underlying_name': row.get('underlying_name'),
                'call_turnover': call_turnover,
                'put_turnover': put_turnover,
                'turnover': total_turnover,
                'call_volume': int(round(call_lots)),
                'put_volume': int(round(put_lots)),
                'volume': int(round(total_lots)),
                'call_ratio': call_ratio,
                'put_ratio': put_ratio,
                'call_put_ratio': (
                    f'{round(call_ratio * 100)}:{round(put_ratio * 100)}'
                    if call_ratio is not None and put_ratio is not None
                    else None
                ),
                'warrant_count': _warrant_row_int(row.get('warrant_count')) or 0,
                'call_count': _warrant_row_int(row.get('call_count')) or 0,
                'put_count': _warrant_row_int(row.get('put_count')) or 0,
            })

        resp = jsonify({
            'success': True,
            'date': date_str,
            'metric': metric,
            'market': market,
            'type': wtype or None,
            'kind': 'put' if wtype == '認售' else ('call' if wtype == '認購' else 'all'),
            'rows': rows,
        })
        resp.headers['Cache-Control'] = 'no-store, no-cache, must-revalidate'
        return resp
    except Exception as e:
        logger.exception('權證 underlying-rankings 失敗')
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/warrants/underlying-rankings/<underlying_code>/warrants', methods=['GET', 'POST'])
def warrants_underlying_children(underlying_code: str):
    """展開標的：回傳該標的當日完整權證成交排行。"""
    try:
        body = request.get_json(silent=True) or {}

        def pick(*keys, default=''):
            for k in keys:
                if k in body and body.get(k) not in (None, ''):
                    return body.get(k)
                if request.args.get(k) not in (None, ''):
                    return request.args.get(k)
            return default

        code = str(underlying_code or pick('underlying', 'underlying_code', default='') or '').strip().upper()
        if not code:
            return jsonify({'success': False, 'error': '缺少標的代號'}), 400

        metric_raw = str(pick('metric', default='turnover') or 'turnover').strip().lower()
        metric = 'volume' if metric_raw == 'volume' else 'turnover'
        market = str(pick('market', default='both') or 'both').strip().lower()
        raw = str(pick('wtype', 'warrantType', 'warrant_type', default='') or '').strip().lower()
        if raw in ('認購', 'call', 'c'):
            wtype = '認購'
        elif raw in ('認售', 'put', 'p'):
            wtype = '認售'
        else:
            wtype = ''
        try:
            limit = int(pick('limit', default=200) or 200)
        except Exception:
            limit = 200
        limit = max(1, min(500, limit))
        date_str = str(pick('date', default='') or '').strip() or None

        db_manager = DatabaseManager.from_request_args(request.args)
        if not db_manager.connect():
            return jsonify({'success': False, 'error': '資料庫連接失敗'}), 500

        try:
            cur = db_manager.connection.cursor()
            if not date_str:
                if market == 'tpex':
                    cur.execute('SELECT MAX(trade_date) AS d FROM tpex_warrant_daily_quotes')
                elif market in {'both', 'all'}:
                    cur.execute(
                        """
                        SELECT MAX(trade_date) AS d FROM (
                            SELECT trade_date FROM tw_warrant_trade
                            UNION ALL
                            SELECT trade_date FROM tpex_warrant_daily_quotes
                        ) t
                        """
                    )
                else:
                    cur.execute('SELECT MAX(trade_date) AS d FROM tw_warrant_trade')
                date_str = _warrant_row_date((cur.fetchone() or {}).get('d'))

            if wtype:
                tw_join = (
                    'INNER JOIN tw_warrant_master m ON m.warrant_code = t.warrant_code '
                    f'AND m.warrant_type = %s AND {_WARRANT_NAME_EQ_M}'
                )
                tpex_join = (
                    'INNER JOIN tpex_warrant_master m ON m.warrant_code = t.warrant_code '
                    f'AND m.warrant_type = %s AND {_WARRANT_NAME_EQ_M}'
                )
            else:
                tw_join = (
                    f'LEFT JOIN tw_warrant_master m ON m.warrant_code = t.warrant_code AND {_WARRANT_NAME_EQ_M}'
                )
                tpex_join = (
                    f'LEFT JOIN tpex_warrant_master m ON m.warrant_code = t.warrant_code AND {_WARRANT_NAME_EQ_M}'
                )

            def lots_sql(turnover_expr: str, volume_expr: str, close_expr: str = 't.close_price') -> str:
                return f"""
                    CASE
                      WHEN {close_expr} IS NOT NULL AND {close_expr} > 0
                           AND {turnover_expr} IS NOT NULL AND {turnover_expr} > 0
                           AND ABS({turnover_expr} - ({volume_expr})::numeric * {close_expr})
                               + ({turnover_expr} * 0.02)
                             < ABS({turnover_expr} - ({volume_expr})::numeric * {close_expr} * 1000)
                      THEN ROUND(({volume_expr})::numeric / 1000.0)
                      ELSE COALESCE(({volume_expr})::numeric, 0)
                    END
                """

            tw_lots = lots_sql('t.turnover', 't.volume')
            tpex_lots = lots_sql('t.trade_value', 't.trade_volume')
            type_sql = _RANK_TYPE_SQL
            order_sql = (
                'turnover DESC NULLS LAST, volume_lots DESC NULLS LAST, warrant_code ASC'
                if metric == 'turnover'
                else 'volume_lots DESC NULLS LAST, turnover DESC NULLS LAST, warrant_code ASC'
            )

            tw_select = f"""
                    SELECT
                        t.warrant_code,
                        t.warrant_name,
                        {type_sql} AS warrant_type,
                        COALESCE(t.turnover, 0)::numeric AS turnover,
                        ({tw_lots})::numeric AS volume_lots,
                        t.close_price,
                        NULLIF(BTRIM(COALESCE(m.underlying_code, mx.underlying_code)), '') AS underlying_code,
                        COALESCE(m.underlying_name, mx.underlying_name) AS underlying_name,
                        'TWSE'::text AS market
                    FROM tw_warrant_trade t
                    {tw_join}
                    {_RANK_XJOIN_TPEX}
                    WHERE t.trade_date = %s::date
                      AND NULLIF(BTRIM(COALESCE(m.underlying_code, mx.underlying_code)), '') = %s
            """
            tpex_select = f"""
                    SELECT
                        t.warrant_code,
                        t.warrant_name,
                        {type_sql} AS warrant_type,
                        COALESCE(t.trade_value, 0)::numeric AS turnover,
                        ({tpex_lots})::numeric AS volume_lots,
                        t.close_price,
                        NULLIF(BTRIM(COALESCE(t.underlying_code, m.underlying_code, mx.underlying_code)), '') AS underlying_code,
                        COALESCE(t.underlying_name, m.underlying_name, mx.underlying_name) AS underlying_name,
                        'TPEX'::text AS market
                    FROM tpex_warrant_daily_quotes t
                    {tpex_join}
                    {_RANK_XJOIN_TW}
                    WHERE t.trade_date = %s::date
                      AND NULLIF(BTRIM(COALESCE(t.underlying_code, m.underlying_code, mx.underlying_code)), '') = %s
            """

            if market == 'tpex':
                params = []
                if wtype:
                    params.append(wtype)
                params.extend([date_str, code, limit])
                sql = f'SELECT * FROM ({tpex_select}) x ORDER BY {order_sql} LIMIT %s'
            elif market in {'both', 'all'}:
                params = []
                if wtype:
                    params.append(wtype)
                params.extend([date_str, code])
                if wtype:
                    params.append(wtype)
                params.extend([date_str, code, limit])
                sql = f'SELECT * FROM ({tw_select} UNION ALL {tpex_select}) x ORDER BY {order_sql} LIMIT %s'
            else:
                params = []
                if wtype:
                    params.append(wtype)
                params.extend([date_str, code, limit])
                sql = f'SELECT * FROM ({tw_select}) x ORDER BY {order_sql} LIMIT %s'

            cur.execute(sql, params)
            rows_raw = cur.fetchall() or []
        finally:
            db_manager.disconnect()

        rows = []
        for idx, row in enumerate(rows_raw):
            rows.append({
                'rank': idx + 1,
                'market': row.get('market'),
                'trade_date': date_str,
                'warrant_code': row.get('warrant_code'),
                'warrant_name': row.get('warrant_name'),
                'warrant_type': row.get('warrant_type'),
                'turnover': _warrant_row_num(row.get('turnover')),
                'volume': int(round(_warrant_row_num(row.get('volume_lots')) or 0)),
                'close_price': _warrant_row_num(row.get('close_price')),
                'underlying_code': row.get('underlying_code') or code,
                'underlying_name': row.get('underlying_name'),
            })

        resp = jsonify({
            'success': True,
            'date': date_str,
            'metric': metric,
            'market': market,
            'type': wtype or None,
            'underlying_code': code,
            'rows': rows,
        })
        resp.headers['Cache-Control'] = 'no-store, no-cache, must-revalidate'
        return resp
    except Exception as e:
        logger.exception('權證 underlying children 失敗')
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/warrants/returns', methods=['GET', 'POST'])
