/*
	Name: SFN.cpp
	License: Apache 2.0
	Author: CLimber-Rong
	Date: 20/02/24 15:39
	Description: Stamon For Native，即本地库的实现
*/

#pragma once

#include "BasicIo.hpp"
#include "DataType.hpp"
#include "ObjectManager.cpp"
#include "SFNException.cpp"
#include "StamonConfig.hpp"
#include "String.hpp"
#include "TypeCalculator.cpp"

#define SFN_PARA_LIST \
	stamon::sfn::SFN &sfn, stamon::datatype::Variable *arg, \
			stamon::vm::ObjectManager *manager

// 用这个宏（SFN Parameter List）可以快速声明SFN函数的参数列表

namespace stamon::sfn {
class SFN;
} // namespace stamon::sfn

namespace dt = stamon::datatype;

namespace stamon::sfn {

// 各SFN端口函数的原型
void sfn_print(SFN_PARA_LIST);
void sfn_input(SFN_PARA_LIST);
void sfn_int(SFN_PARA_LIST);
void sfn_float(SFN_PARA_LIST);
void sfn_bool(SFN_PARA_LIST);
void sfn_str(SFN_PARA_LIST);
void sfn_len(SFN_PARA_LIST);
void sfn_typeof(SFN_PARA_LIST);
void sfn_chr(SFN_PARA_LIST);
void sfn_ord(SFN_PARA_LIST);
void sfn_substr(SFN_PARA_LIST);
void sfn_find(SFN_PARA_LIST);
void sfn_split(SFN_PARA_LIST);
void sfn_join(SFN_PARA_LIST);
void sfn_throw(SFN_PARA_LIST);
void sfn_system(SFN_PARA_LIST);
void sfn_exit(SFN_PARA_LIST);
void sfn_version(SFN_PARA_LIST);

String getDataTypeName(int type) {
	switch (type) {
	case stamon::datatype::NullTypeID:
		return String("null");

	case stamon::datatype::ClassTypeID:
		return String("class");

	case stamon::datatype::MethodTypeID:
		return String("function");

	case stamon::datatype::IntegerTypeID:
		return String("int");

	case stamon::datatype::FloatTypeID:
		return String("float");

	case stamon::datatype::DoubleTypeID:
		return String("double");

	case stamon::datatype::ObjectTypeID:
		return String("object");

	case stamon::datatype::SequenceTypeID:
		return String("sequence");

	case stamon::datatype::StringTypeID:
		return String("string");

	case -1:
		return String("identifier");

	default:
		return String("unknown");
	}
}

String getDataTypeName(datatype::DataType *dt) {
	return getDataTypeName(dt->getType());
}

using stamon::toString; // 防止命名隐藏

String toString(log::Exception *ex, datatype::DataType *dt) {
	switch (dt->getType()) {
	case datatype::IntegerTypeID:
		return toString(((datatype::IntegerType *) dt)->getVal());

	case datatype::FloatTypeID:
		return toString(((datatype::FloatType *) dt)->getVal());

	case datatype::DoubleTypeID:
		return toString(((datatype::DoubleType *) dt)->getVal());

	case datatype::StringTypeID:
		return ((datatype::StringType *) dt)->getVal();

	case datatype::NullTypeID:
		return String("null");

	case datatype::SequenceTypeID: {
		const ArrayList<datatype::Variable *> &list
				= ((datatype::SequenceType *) dt)->getVal();

		String rst("{ ");

		for (int i = 0, len = list.size(); i < len; i++) {
			if (i != 0) {
				rst = rst + String(", ");
			}

			datatype::DataType *item = list[i]->data;
			if (item->getType() == datatype::StringTypeID) {
				rst = rst + String("\"") + toString(ex, item) + String("\"");
			} else {
				rst = rst + toString(ex, item);
			}
		}

		return rst + String(" }");
	}

	case datatype::ClassTypeID:
		return String("<class>");

	case datatype::MethodTypeID:
		return String("<function>");

	case datatype::ObjectTypeID:
		return String("<object>");

	default:
		THROW(exception::sfn::SFNError("str()", "unknown data-type"));
		return String("");
	}
}

class SFN {
	HashMap<String, void (*)(SFN_PARA_LIST)> sfn_functions;

public:
	log::Exception *ex;
	vm::ObjectManager *manager;

	SFN() {
	}

	SFN(log::Exception *e, vm::ObjectManager *objman) {
		ex = e;
		manager = objman;

		// 在这里将库函数按接口号填入
		sfn_functions.put(String("print"), sfn_print);
		sfn_functions.put(String("input"), sfn_input);
		sfn_functions.put(String("int"), sfn_int);
		sfn_functions.put(String("float"), sfn_float);
		sfn_functions.put(String("bool"), sfn_bool);
		sfn_functions.put(String("str"), sfn_str);
		sfn_functions.put(String("len"), sfn_len);
		sfn_functions.put(String("typeof"), sfn_typeof);
		sfn_functions.put(String("chr"), sfn_chr);
		sfn_functions.put(String("ord"), sfn_ord);
		sfn_functions.put(String("substr"), sfn_substr);
		sfn_functions.put(String("find"), sfn_find);
		sfn_functions.put(String("split"), sfn_split);
		sfn_functions.put(String("join"), sfn_join);
		sfn_functions.put(String("throw"), sfn_throw);
		sfn_functions.put(String("system"), sfn_system);
		sfn_functions.put(String("exit"), sfn_exit);
		sfn_functions.put(String("version"), sfn_version);
	}

	void call(const String &port, datatype::Variable *arg) {
		if (!sfn_functions.exist(port)) {
			THROW(exception::sfn::SFNError("call()", "undefined sfn port"));
			return;
		}
		sfn_functions.get(port)(*this, arg, manager);
	}
};

void sfn_print(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::StringTypeID) {
		THROW(exception::sfn::SFNError("sfn_print()", "invalid type"));
		return;
	}

	platform_print(((datatype::StringType *) val)->getVal());
}

void sfn_input(SFN_PARA_LIST) {
	arg->data = manager->MallocObject<datatype::StringType>(platform_input());
}

void sfn_int(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;
	datatype::DataType *val = arg->data;

	switch (val->getType()) {
	case datatype::IntegerTypeID: {
		break;
	}

	case datatype::FloatTypeID: {
		arg->data = manager->MallocObject<datatype::IntegerType>(
				(int) (((datatype::FloatType *) val)->getVal()));
		break;
	}

	case datatype::DoubleTypeID: {
		arg->data = manager->MallocObject<datatype::IntegerType>(
				(int) (((datatype::DoubleType *) val)->getVal()));
		break;
	}

	case datatype::StringTypeID: {
		String src = ((datatype::StringType *) val)->getVal();
		int len = src.length();

		if (len == 0) {
			THROW(exception::sfn::SFNError(
					"sfn_int()", "invalid integer format"));
			return;
		}

		int i = 0;
		bool positive = true;
		if (src[0] == '+' || src[0] == '-') {
			positive = src[0] == '+';
			i = 1;
			if (i == len) {
				THROW(exception::sfn::SFNError(
						"sfn_int()", "invalid integer format"));
				return;
			}
		}

		// 统一以负数累加，使正负号共用同一个溢出界限INT_MIN
		const int minVal = (-2147483647 - 1);
		int dst = 0;
		for (; i < len; i++) {
			String::char_type c = src[i];
			if (c < '0' || c > '9') {
				THROW(exception::sfn::SFNError(
						"sfn_int()", "invalid integer format"));
				return;
			}

			int d = c - '0';
			if (dst < minVal / 10) {
				THROW(exception::sfn::SFNError(
						"sfn_int()", "integer overflow"));
				return;
			}
			dst *= 10;
			if (dst < minVal + d) {
				THROW(exception::sfn::SFNError(
						"sfn_int()", "integer overflow"));
				return;
			}
			dst -= d;
		}

		if (positive) {
			if (dst == minVal) {
				THROW(exception::sfn::SFNError(
						"sfn_int()", "integer overflow"));
				return;
			}
			dst = -dst;
		}

		arg->data = manager->MallocObject<datatype::IntegerType>(dst);
		break;
	}

	default: {
		THROW(exception::sfn::SFNError("sfn_int()", "invalid type"));
	}
	}
}

void sfn_float(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;
	datatype::DataType *val = arg->data;

	switch (val->getType()) {
	case datatype::IntegerTypeID: {
		arg->data = manager->MallocObject<datatype::FloatType>(
				(float) ((datatype::IntegerType *) val)->getVal());
		break;
	}

	case datatype::FloatTypeID: {
		break;
	}

	case datatype::DoubleTypeID: {
		arg->data = manager->MallocObject<datatype::FloatType>(
				(float) ((datatype::DoubleType *) val)->getVal());
		break;
	}

	case datatype::StringTypeID: {
		String src = ((datatype::StringType *) val)->getVal();
		int len = src.length();

		if (len == 0) {
			THROW(exception::sfn::SFNError(
					"sfn_float()", "invalid float format"));
			return;
		}

		int i = 0;
		bool negative = false;
		if (src[0] == '+' || src[0] == '-') {
			negative = src[0] == '-';
			i = 1;
			if (i == len) {
				THROW(exception::sfn::SFNError(
						"sfn_float()", "invalid float format"));
				return;
			}
		}

		float result = 0.0f;
		int digits = 0;
		bool has_dot = false;
		float scale = 1.0f;

		while (i < len) {
			String::char_type c = src[i];
			if (c == '.') {
				if (has_dot) {
					THROW(exception::sfn::SFNError(
							"sfn_float()", "invalid float format"));
					return;
				}
				has_dot = true;
				i++;
				continue;
			}

			if (c < '0' || c > '9') {
				THROW(exception::sfn::SFNError(
						"sfn_float()", "invalid float format"));
				return;
			}

			digits++;
			if (has_dot) {
				scale *= 10.0f;
				result += (c - '0') / scale;
			} else {
				result = result * 10.0f + (c - '0');
			}
			i++;
		}

		if (digits == 0) {
			// 只有符号、只有小数点，或者符号加小数点
			THROW(exception::sfn::SFNError(
					"sfn_float()", "invalid float format"));
			return;
		}

		arg->data = manager->MallocObject<datatype::FloatType>(
				negative ? -result : result);
		break;
	}

	default:
		THROW(exception::sfn::SFNError("sfn_float()", "invalid type"));
		return;
	}
}

void sfn_bool(SFN_PARA_LIST) {
	arg->data = manager->MallocObject<datatype::IntegerType>(
			vm::TypeCalculator::toBool(arg->data));
}

void sfn_str(SFN_PARA_LIST) {
	datatype::DataType *val = arg->data;
	if (val->getType() == datatype::StringTypeID) {
		return;
	}

	arg->data = manager->MallocObject<datatype::StringType>(
			toString(sfn.ex, val));
}

void sfn_len(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	switch (val->getType()) {
	case datatype::SequenceTypeID:
		arg->data = manager->MallocObject<datatype::IntegerType>(
				((datatype::SequenceType *) val)->getVal().size());
		break;

	case datatype::StringTypeID:
		arg->data = manager->MallocObject<datatype::IntegerType>(
				((datatype::StringType *) val)->getVal().length());
		break;

	default:
		THROW(exception::sfn::SFNError("sfn_len()", "invalid type"));
	}
}

void sfn_typeof(SFN_PARA_LIST) {
	arg->data = manager->MallocObject<datatype::StringType>(
			getDataTypeName(arg->data));
}

void sfn_chr(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::IntegerTypeID) {
		THROW(exception::sfn::SFNError("sfn_chr()", "invalid type"));
		return;
	}

	byte code = ((datatype::IntegerType *) val)->getVal();

	String::char_type buf[2] = { (String::char_type) code, '\0' };
	arg->data = manager->MallocObject<datatype::StringType>(String(buf));
}

void sfn_ord(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::StringTypeID) {
		THROW(exception::sfn::SFNError("sfn_ord()", "invalid type"));
		return;
	}

	String src = ((datatype::StringType *) val)->getVal();
	if (src.length() != 1) {
		THROW(exception::sfn::SFNError(
				"sfn_ord()", "expected a single character"));
		return;
	}

	arg->data = manager->MallocObject<datatype::IntegerType>((int) src[0]);
}

void sfn_substr(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::SequenceTypeID) {
		THROW(exception::sfn::SFNError("sfn_substr()", "invalid type"));
		return;
	}

	const ArrayList<datatype::Variable *> &list
			= ((datatype::SequenceType *) val)->getVal();
	if (list.size() != 3) {
		THROW(exception::sfn::SFNError(
				"sfn_substr()", "expected {string, start, end}"));
		return;
	}

	if (list[0]->data->getType() != datatype::StringTypeID
			|| list[1]->data->getType() != datatype::IntegerTypeID
			|| list[2]->data->getType() != datatype::IntegerTypeID) {
		THROW(exception::sfn::SFNError("sfn_substr()", "invalid type"));
		return;
	}

	String src = ((datatype::StringType *) list[0]->data)->getVal();
	int start = ((datatype::IntegerType *) list[1]->data)->getVal();
	int end = ((datatype::IntegerType *) list[2]->data)->getVal();
	int len = src.length();

	if (start < 0 || end > len || start > end) {
		THROW(exception::sfn::SFNError("sfn_substr()", "invalid range"));
		return;
	}

	arg->data = manager->MallocObject<datatype::StringType>(
			src.substring(start, end));
}

int findSubstring(const String &src, const String &pattern) {
	if (pattern.empty()) {
		return 0;
	}

	for (int i = 0, len = src.length(); i <= len - (int) pattern.length();
			i++) {
		bool match = true;

		for (int j = 0, size = pattern.length(); j < size; j++) {
			if (src[i + j] != pattern[j]) {
				match = false;
				break;
			}
		}

		if (match) {
			return i;
		}
	}

	return -1;
}

void sfn_find(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::SequenceTypeID) {
		THROW(exception::sfn::SFNError("sfn_find()", "invalid type"));
		return;
	}

	const ArrayList<datatype::Variable *> &list
			= ((datatype::SequenceType *) val)->getVal();

	if (list.size() != 2) {
		THROW(exception::sfn::SFNError(
				"sfn_find()", "expected {string, pattern}"));
		return;
	}

	if (list[0]->data->getType() != datatype::StringTypeID
			|| list[1]->data->getType() != datatype::StringTypeID) {
		THROW(exception::sfn::SFNError("sfn_find()", "invalid type"));
		return;
	}

	String src = ((datatype::StringType *) list[0]->data)->getVal();
	String pattern = ((datatype::StringType *) list[1]->data)->getVal();

	arg->data = manager->MallocObject<datatype::IntegerType>(
			findSubstring(src, pattern));
}

void sfn_split(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::SequenceTypeID) {
		THROW(exception::sfn::SFNError("sfn_split()", "invalid type"));
		return;
	}

	const ArrayList<datatype::Variable *> &list
			= ((datatype::SequenceType *) val)->getVal();

	if (list.size() != 2) {
		THROW(exception::sfn::SFNError(
				"sfn_split()", "expected {string, separator)"));
		return;
	}

	if (list[0]->data->getType() != datatype::StringTypeID
			|| list[1]->data->getType() != datatype::StringTypeID) {
		THROW(exception::sfn::SFNError("sfn_split()", "invalid type"));
		return;
	}

	String src = ((datatype::StringType *) list[0]->data)->getVal();
	String sep = ((datatype::StringType *) list[1]->data)->getVal();

	if (sep.empty()) {
		THROW(exception::sfn::SFNError("sfn_split()", "empty separator"));
		return;
	}

	datatype::SequenceType *result
			= manager->MallocObject<datatype::SequenceType>(0);

	manager->OPND.add(result); // 压入GCRoot，防止后续分配触发GC时result被回收

	int begin = 0;
	while (true) {
		int pos = findSubstring(src.substring(begin, src.length()), sep);
		if (pos < 0) {
			break;
		}

		pos += begin;

		result->sequence.add(new datatype::Variable(
				manager->MallocObject<datatype::StringType>(
						src.substring(begin, pos))));

		begin = pos + sep.length();
	}

	result->sequence.add(
			new datatype::Variable(manager->MallocObject<datatype::StringType>(
					src.substring(begin, src.length()))));

	manager->OPND.erase(manager->OPND.size() - 1);

	arg->data = result;
}

void sfn_join(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::SequenceTypeID) {
		THROW(exception::sfn::SFNError("sfn_join()", "invalid type"));
		return;
	}

	const ArrayList<datatype::Variable *> &list
			= ((datatype::SequenceType *) val)->getVal();

	if (list.size() != 2) {
		THROW(exception::sfn::SFNError(
				"sfn_join()", "expected {sequence, separator}"));
		return;
	}

	if (list[0]->data->getType() != datatype::SequenceTypeID
			|| list[1]->data->getType() != datatype::StringTypeID) {
		THROW(exception::sfn::SFNError("sfn_join()", "invalid type"));
		return;
	}

	const ArrayList<datatype::Variable *> &items
			= ((datatype::SequenceType *) list[0]->data)->getVal();

	String sep = ((datatype::StringType *) list[1]->data)->getVal();
	String result;

	for (int i = 0, len = items.size(); i < len; i++) {
		if (i != 0) {
			result = result + sep;
		}
		result = result + toString(ex, items[i]->data);
	}

	arg->data = manager->MallocObject<datatype::StringType>(result);
}

void sfn_throw(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::StringTypeID) {
		THROW(exception::sfn::SFNError("sfn_throw()", "invalid type"));
		return;
	}

	THROW(exception::sfn::SFNError(
			"sfn_throw()", ((datatype::StringType *) val)->getVal()));
}

void sfn_system(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::StringTypeID) {
		THROW(exception::sfn::SFNError("sfn_system()", "invalid type"));
		return;
	}

	int status = platform_system(((datatype::StringType *) val)->getVal());
	arg->data = manager->MallocObject<datatype::IntegerType>(status);
}

void sfn_exit(SFN_PARA_LIST) {
	log::Exception *ex = sfn.ex;

	datatype::DataType *val = arg->data;
	if (val->getType() != datatype::IntegerTypeID) {
		THROW(exception::sfn::SFNError("sfn_exit()", "invalid type"));
		return;
	}

	platform_exit(((datatype::IntegerType *) val)->getVal());
}

void sfn_version(SFN_PARA_LIST) {
	arg->data = manager->MallocObject<datatype::StringType>(
			toString(config::STAMON_VER_X) + String(".")
			+ toString(config::STAMON_VER_Y) + String(".")
			+ toString(config::STAMON_VER_Z));
}

} // namespace stamon::sfn

#undef SFN_PARA_LIST
