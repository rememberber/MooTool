package com.luoboduner.moo.tool.dao;

import com.luoboduner.moo.tool.domain.TFuncHistory;
import org.apache.ibatis.annotations.Param;

import java.util.List;

public interface TFuncHistoryMapper {

    int insert(TFuncHistory record);

    int insertWithinLimits(@Param("record") TFuncHistory record, @Param("entryBytes") long entryBytes,
                           @Param("maxCount") int maxCount, @Param("maxToolBytes") long maxToolBytes,
                           @Param("maxTotalBytes") long maxTotalBytes);

    List<TFuncHistory> selectMetadataPage(@Param("funcType") String funcType, @Param("keyword") String keyword,
                                          @Param("cutoff") String cutoff, @Param("pageSize") int pageSize,
                                          @Param("offset") int offset);
    int countVisible(@Param("funcType") String funcType, @Param("keyword") String keyword, @Param("cutoff") String cutoff);
    TFuncHistory selectBoundedByPrimaryKey(@Param("id") Integer id, @Param("funcType") String funcType,
                                           @Param("maxBytes") long maxBytes);
    int countExpired(@Param("funcType") String funcType, @Param("cutoff") String cutoff);
    int deleteExpired(@Param("funcType") String funcType, @Param("cutoff") String cutoff);

    TFuncHistory selectByPrimaryKey(Integer id);

    List<TFuncHistory> selectByFuncType(@Param("funcType") String funcType);

    List<TFuncHistory> selectByFuncTypeAndFilter(@Param("funcType") String funcType,
                                                 @Param("keyword") String keyword);

    int deleteByPrimaryKey(Integer id);

    int deleteAllByFuncType(@Param("funcType") String funcType);

    int countByFuncType(@Param("funcType") String funcType);

    int deleteBeyondLimit(@Param("funcType") String funcType, @Param("maxCount") int maxCount);
}
